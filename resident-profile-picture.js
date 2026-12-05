const multer = require("multer");
const sharp = require("sharp");

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 6 * 1024 * 1024, files: 1, parts: 2 }
}).single("picture");
const formats = new Map([
    ["jpeg", "image/jpeg"],
    ["png", "image/png"],
    ["webp", "image/webp"]
]);

async function normalizePicture(file) {
    if (!file || !Buffer.isBuffer(file.buffer)) throw new Error("Missing picture");
    const image = sharp(file.buffer, { limitInputPixels: 25_000_000, failOn: "warning" });
    const { format, width, height, pages } = await image.metadata();
    if (!formats.has(format) || formats.get(format) !== file.mimetype ||
        !width || !height || width > 8192 || height > 8192 || (pages || 1) > 1) {
        throw new Error("Invalid picture");
    }
    return image.autoOrient().resize(384, 384, { fit: "cover" })
        .webp({ quality: 82 }).toBuffer();
}

function registerResidentPictureRoutes(app, pool, requireAuth, requireResident) {
    const endpoint = "/api/resident/profile-picture";
    const auth = [requireAuth, requireResident];

    function secureImageResponse(_req, res, next) {
        res.set("Cache-Control", "private, no-store");
        res.set("X-Content-Type-Options", "nosniff");
        next();
    }

    function storageFailure(error, _req, res, next) {
        if (res.headersSent) return next(error);
        console.error("Resident profile image storage:", error.code || "database error");
        return res.status(503).json({
            success: false,
            code: "PROFILE_PICTURE_STORAGE_UNAVAILABLE",
            message: "Profile picture storage is temporarily unavailable."
        });
    }

    app.get(endpoint, ...auth, secureImageResponse, async (req, res) => {
        const { rows: [picture] } = await pool.query(
            "SELECT image_data FROM public.resident_profile_pictures WHERE user_id = $1",
            [req.auth.userId]
        );
        if (!picture) return res.sendStatus(204);
        return res.type("image/webp").send(picture.image_data);
    });

    app.put(endpoint, ...auth, secureImageResponse, (req, res, next) => {
        upload(req, res, error => {
            if (!error) return next();
            const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
            return res.status(status).json({ success: false, message: "Choose one image under 6 MB." });
        });
    }, async (req, res) => {
        let image;
        try {
            image = await normalizePicture(req.file);
            if (image.length > 262144) throw new Error("Encoded image is too large");
        } catch {
            return res.status(400).json({ success: false, message: "Choose a valid JPEG, PNG, or WebP image." });
        }
        await pool.query(`
            INSERT INTO public.resident_profile_pictures (user_id, image_data)
            VALUES ($1, $2)
            ON CONFLICT (user_id) DO UPDATE
               SET image_data = EXCLUDED.image_data, updated_at = now()
        `, [req.auth.userId, image]);
        return res.json({ success: true });
    });

    app.delete(endpoint, ...auth, secureImageResponse, async (req, res) => {
        await pool.query("DELETE FROM public.resident_profile_pictures WHERE user_id = $1", [req.auth.userId]);
        return res.sendStatus(204);
    });

    app.use(endpoint, storageFailure);
}

module.exports = { normalizePicture, registerResidentPictureRoutes };
