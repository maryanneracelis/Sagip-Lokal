require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

pool.query("SELECT COUNT(*) FROM public.reports")
    .then(r => console.log("Connected! Reports in table:", r.rows[0].count))
    .catch(e => console.error("Failed:", e.message))
    .finally(() => pool.end());
    