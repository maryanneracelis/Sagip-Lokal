(function () {
    const api = window.SagipApi;
    const pictures = document.querySelectorAll("[data-resident-picture]");
    if (!pictures.length) return;

    const endpoint = "/api/resident/profile-picture";
    const fallback = "images/User.png";
    let pictureUrl;
    let pictureRevision = 0;
    let pictureServiceMissing = false;
    const translate = text => window.SagipLanguage?.translate(text) ?? text;

    function displayPicture(blob) {
        const preview = document.querySelector(".picture-notice img[src]");
        if (pictureUrl) URL.revokeObjectURL(pictureUrl);
        pictureUrl = blob ? URL.createObjectURL(blob) : undefined;
        for (const image of pictures) image.src = pictureUrl || fallback;
        if (preview) preview.src = pictureUrl || fallback;
        document.querySelector("[data-remove]")?.toggleAttribute("hidden", !pictureUrl);
    }

    api.pollVisible(async () => {
        const revision = pictureRevision;
        const response = await api.request(endpoint, { requireSession: true, cache: "no-store" });
        if (response.status === 404) pictureServiceMissing = true;
        if (!response.ok) return;
        pictureServiceMissing = false;
        const blob = response.status === 204 ? null : await response.blob();
        if (revision === pictureRevision) displayPicture(blob);
    });

    const editor = document.getElementById("profile-picture-edit");
    if (!editor) return;

    const dialog = document.getElementById("profile-picture-dialog");
    const actions = dialog.querySelector(".picture-actions");
    const preview = dialog.querySelector(".picture-preview");
    const heading = dialog.querySelector("h2");
    const notice = dialog.querySelector(".picture-notice");
    const canvas = preview.querySelector("canvas");
    const form = dialog.querySelector("form");
    const [x, y] = preview.querySelectorAll("input");
    const input = document.getElementById("profile-picture-file");
    const camera = document.getElementById("profile-picture-camera");
    let selected;
    let selectionRevision = 0;
    let saving = false;
    let releasePosition;

    function show(mode, message = "") {
        if (message !== "View profile picture") notice.querySelector("img").removeAttribute("src");
        actions.hidden = mode !== "actions";
        preview.hidden = mode !== "preview";
        notice.hidden = mode !== "notice";
        const titles = { actions: "Profile picture", preview: "Profile picture preview", notice: message };
        heading.textContent = translate(titles[mode]);
        if (!dialog.open) {
            dialog.showModal();
            releasePosition?.();
            releasePosition = api.positionInViewport(dialog);
        }
        if (mode === "preview") form.querySelector('[type=submit]').focus();
        if (mode === "notice") notice.querySelector("button").focus();
    }

    editor.addEventListener("click", () => show("actions"));
    dialog.addEventListener("close", () => {
        if (dialog.open) return;
        releasePosition?.();
        releasePosition = undefined;
        selectionRevision++;
        selected?.close();
        selected = undefined;
        input.value = "";
        camera.value = "";
        editor.focus({ preventScroll: true });
    });
    let backdropPressed = false;
    function outsideSheet(event) {
        if (event.target !== dialog) return false;
        const { left, right, top, bottom } = dialog.getBoundingClientRect();
        return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
    }
    dialog.addEventListener("pointerdown", event => { backdropPressed = outsideSheet(event); });
    dialog.addEventListener("click", event => {
        if (backdropPressed && outsideSheet(event)) dialog.close();
        backdropPressed = false;
    });

    function openPicker(picker) {
        try {
            picker.click();
        } catch {
            show("notice", "Unable to open the camera or gallery. Check your device permissions.");
        }
    }
    actions.querySelector("[data-gallery]").addEventListener("click", () => openPicker(input));
    actions.querySelector("[data-camera]").addEventListener("click", () => openPicker(camera));
    actions.querySelector("[data-view]").addEventListener("click", () => {
        notice.querySelector("img").src = pictureUrl || fallback;
        show("notice", "View profile picture");
    });

    function drawCrop() {
        if (!selected) return;
        const side = Math.min(selected.width, selected.height);
        const left = (selected.width - side) * Number(x.value) / 100;
        const top = (selected.height - side) * Number(y.value) / 100;
        const context = canvas.getContext("2d");
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(selected, left, top, side, side, 0, 0, canvas.width, canvas.height);
    }

    async function preparePicture(event) {
        const file = event.target.files[0];
        if (!file) return;
        const revision = ++selectionRevision;
        try {
            if (file.size > 6 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
                throw new Error("Choose a JPEG, PNG, or WebP image under 6 MB.");
            }
            const bitmap = await createImageBitmap(file);
            if (revision !== selectionRevision) {
                bitmap.close();
                return;
            }
            if (bitmap.width * bitmap.height > 25_000_000 || Math.max(bitmap.width, bitmap.height) > 8192) {
                bitmap.close();
                throw new Error("This image is too large. Choose a smaller picture.");
            }
            selected?.close();
            selected = bitmap;
            x.value = y.value = 50;
            x.parentElement.hidden = bitmap.width <= bitmap.height;
            y.parentElement.hidden = bitmap.height <= bitmap.width;
            drawCrop();
            show("preview");
        } catch (error) {
            if (revision === selectionRevision) show("notice", error.message || "Unable to open this image.");
        } finally {
            event.target.value = "";
        }
    }

    for (const picker of [input, camera]) picker.addEventListener("change", preparePicture);
    for (const position of [x, y]) position.addEventListener("input", drawCrop);
    for (const close of dialog.querySelectorAll("[data-close]")) close.addEventListener("click", () => dialog.close());

    async function save(remove) {
        if (saving || (remove ? !pictureUrl : !selected)) return;
        saving = true;
        try {
            await api.withLoading(async () => {
                let blob;
                let body;
                if (!remove) {
                    blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.9));
                    if (!blob || blob.type !== "image/webp") throw new Error("Unable to prepare the profile picture.");
                    body = new FormData();
                    body.append("picture", blob, "profile.webp");
                }
                const response = await api.request(endpoint, {
                    method: remove ? "DELETE" : "PUT", body, requireSession: true, loading: false
                });
                if (!response.ok) {
                    if (response.status === 404) throw new Error("Profile picture updates are unavailable on this server.");
                    const result = await response.json().catch(() => null);
                    throw new Error(result?.message || "Unable to update your profile picture. Please try again.");
                }
                pictureRevision++;
                displayPicture(blob);
            }, remove ? "Removing profile picture..." : "Updating profile picture...");
            show("notice", remove ? "Profile picture removed." : "Profile picture updated.");
        } catch (error) {
            show("notice", pictureServiceMissing && error instanceof api.ConnectionError
                ? "Profile picture updates are unavailable on this server." : error.message);
        } finally {
            saving = false;
        }
    }

    form.addEventListener("submit", event => {
        event.preventDefault();
        void save(false);
    });
    actions.querySelector("[data-remove]").addEventListener("click", () => void save(true));
    window.addEventListener("pagehide", event => {
        if (event.persisted) return;
        selectionRevision++;
        selected?.close();
        if (pictureUrl) URL.revokeObjectURL(pictureUrl);
    });
})();
