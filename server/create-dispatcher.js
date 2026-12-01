require("dotenv").config();
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");

const [, , dispatchId, password, name] = process.argv;
if (!dispatchId || !password || !name) {
  console.log("Usage: node create-dispatcher.js D202410192 'YourPassword' 'Full Name'");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

bcrypt.hash(password, 10)
  .then(hash => pool.query(
    `INSERT INTO dispatchers (dispatch_id, password_hash, name, role, shift, on_duty)
     VALUES ($1, $2, $3, 'Lead Desk Officer / Dispatcher', 'Day Shift (6:00 - 18:00)', true)
     ON CONFLICT (dispatch_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name`,
    [dispatchId, hash, name]))
  .then(() => console.log("Dispatcher saved:", dispatchId))
  .catch(e => console.error("Failed:", e.message))
  .finally(() => pool.end());