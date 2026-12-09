const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const destination = path.join(root, "www");

// Frontend folders only
const folders = [
    "images",
    "libs"
];

// Frontend files only
const files = [
    // HTML
    "archive.html",
    "chat.html",
    "confirmation.html",
    "create-complaint.html",
    "desktop.html",
    "index.html",
    "login.html",
    "manage-profile.html",
    "menu.html",
    "notification.html",
    "reports.html",
    "settings.html",
    "sucessful.html",
    "switch-login.html",

    // CSS
    "app.css",
    "archive.css",
    "complaint.css",
    "desktop.css",
    "emergency-sos.css",
    "interaction.css",
    "login.css",
    "language-options.css",
    "loading.css",
    "manage-profile.css",
    "profile-picture.css",
    "settings.css",
    "style.css",
    "switch-login.css",
    "tablet.css",

    // JavaScript
    "api.js",
    "app.js",
    "auth.js",
    "emergency-sos.js",
    "resident-fingerprint-ui.js",
    "profile-picture.js",
    "registration-mobile.js",
    "resident-validation.js",
    "registration-birthday.js",
    "registration-terms.js",
    "save-document.js",
    "settings-language.js",
    "settings.js",
    "script.js"
];

// Create www if it does not exist
fs.mkdirSync(destination, { recursive: true });

// Copy frontend folders
for (const folder of folders) {
    const source = path.join(root, folder);
    const target = path.join(destination, folder);

    if (!fs.existsSync(source)) {
        console.error(`Missing folder: ${folder}`);
        process.exit(1);
    }

    fs.cpSync(source, target, {
        recursive: true,
        force: true
    });

    console.log(`Copied folder: ${folder}`);
}

// Copy frontend files
for (const file of files) {
    const source = path.join(root, file);
    const target = path.join(destination, file);

    if (!fs.existsSync(source)) {
        console.error(`Missing file: ${file}`);
        process.exit(1);
    }

    fs.copyFileSync(source, target);

    console.log(`Copied file: ${file}`);
}

console.log("\nSAGIP LOKAL frontend updated successfully!");
console.log(`Destination: ${destination}`);
