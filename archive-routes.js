"use strict";

module.exports = function registerArchiveRoutes({

    app,
    pool,
    requireAuth,
    requireResident,
    LOCATION_SETTINGS

}) {

    const auth = [
        requireAuth,
        requireResident
    ];


    /* =========================================
       PREVENT CACHING
    ========================================= */

    const noStore = (req, res, next) => {

        res.set("Cache-Control", "no-store");

        next();

    };


    /* =========================================
       VALIDATE REPORT ID
    ========================================= */

    function validateId(req, res, next) {

        const id = req.params.id;

        if (
            !/^[1-9]\d{0,18}$/.test(id) ||
            BigInt(id) > 9223372036854775807n
        ) {

            return res.status(400).json({
                success: false,
                message: "Invalid report ID."
            });

        }

        req.reportId = id;

        next();

    }


    const values = req => [

        req.reportId,
        req.auth.userId,
        LOCATION_SETTINGS.barangay

    ];


    /* =========================================
       ERROR HANDLING
    ========================================= */

    function route(handler) {

        return async (req, res) => {

            try {

                await handler(req, res);

            } catch (error) {

                console.error(
                    "Archive error:",
                    error.code || error.name
                );

                res.status(500).json({

                    success: false,

                    message:
                        "Unable to complete this request. Please try again."

                });

            }

        };

    }


    function notFound(res) {

        return res.status(404).json({

            success: false,

            message:
                "Report not found or no longer available."

        });

    }


    /* =========================================
       MOVE REPORT OR CONVERSATION TO ARCHIVE
    ========================================= */

    app.delete(

        "/api/reports/:id",

        requireAuth,

        validateId,

        noStore,

        route(async (req, res) => {

            const role = req.auth.role;

            let result;


            if (role === "resident") {

                result = await pool.query(`

                    UPDATE public.reports

                    SET resident_archived_at = NOW()

                    WHERE id = $1

                        AND resident_id = $2

                        AND barangay = $3

                        AND deleted_at IS NULL

                        AND resident_archived_at IS NULL

                        AND resident_removed_at IS NULL

                    RETURNING id

                `, values(req));


            } else if (

                ["admin", "system_admin"].includes(role)

            ) {

                // Preserve existing administrator behavior.

                result = await pool.query(`

                    UPDATE public.reports

                    SET
                        deleted_at = NOW(),
                        deleted_by = $2

                    WHERE id = $1

                        AND barangay = $3

                        AND deleted_at IS NULL

                    RETURNING id

                `, values(req));

            } else {

                return res.status(403).json({

                    success: false,

                    message:
                        "You cannot remove this report."

                });

            }


            if (!result.rowCount) {

                return notFound(res);

            }


            return res.json({

                success: true,

                message: role === "resident"
                    ? "Moved to Archive."
                    : "Report removed from active reports."

            });

        })

    );


    /* =========================================
       GET ARCHIVED REPORTS
    ========================================= */

    app.get(

        "/api/archive",

        ...auth,

        noStore,

        route(async (req, res) => {

            const { rows } = await pool.query(`

                SELECT

                    id,
                    reference,
                    category,
                    status,

                    created_at AS "timestamp",

                    resident_archived_at AS "archivedAt"

                FROM public.reports

                WHERE resident_id = $1

                    AND barangay = $2

                    AND deleted_at IS NULL

                    AND resident_archived_at IS NOT NULL

                    AND resident_removed_at IS NULL

                ORDER BY

                    resident_archived_at DESC,

                    id DESC

            `, [

                req.auth.userId,

                LOCATION_SETTINGS.barangay

            ]);


            return res.json({

                success: true,

                reports: rows

            });

        })

    );


    /* =========================================
       RESTORE ARCHIVED REPORT
    ========================================= */

    app.patch(

        "/api/archive/:id/restore",

        ...auth,

        validateId,

        noStore,

        route(async (req, res) => {

            const result = await pool.query(`

                UPDATE public.reports

                SET resident_archived_at = NULL

                WHERE id = $1

                    AND resident_id = $2

                    AND barangay = $3

                    AND deleted_at IS NULL

                    AND resident_archived_at IS NOT NULL

                    AND resident_removed_at IS NULL

                RETURNING id

            `, values(req));


            if (!result.rowCount) {

                return notFound(res);

            }


            return res.json({

                success: true,

                message: "Report restored."

            });

        })

    );


    /* =========================================
       PERMANENT REMOVAL FROM RESIDENT ACCOUNT
    ========================================= */

    app.delete(

        "/api/archive/:id",

        ...auth,

        validateId,

        noStore,

        route(async (req, res) => {

            if (req.body?.confirm !== true) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Confirm permanent removal first."

                });

            }


            const result = await pool.query(`

                UPDATE public.reports

                SET resident_removed_at = NOW()

                WHERE id = $1

                    AND resident_id = $2

                    AND barangay = $3

                    AND deleted_at IS NULL

                    AND resident_archived_at IS NOT NULL

                    AND resident_removed_at IS NULL

                RETURNING id

            `, values(req));


            if (!result.rowCount) {

                return notFound(res);

            }


            return res.json({

                success: true,

                message:
                    "Permanently removed from your account."

            });
        })
    );
};