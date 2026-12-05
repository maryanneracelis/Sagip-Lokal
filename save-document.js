(function () {
    async function saveDocument(blob, filename, browserSave) {
        if (window.Capacitor?.getPlatform() === "android") {
            const data = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result.split(",")[1]);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
            });
            const result = await window.Capacitor.Plugins.SaveDocument.save({
                data, filename, mimeType: blob.type || "application/octet-stream"
            });
            return result.saved;
        }

        if (browserSave) {
            browserSave();
        } else {
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = filename;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30_000);
        }
        return false;
    }

    window.SagipDocuments = { save: saveDocument };
})();
