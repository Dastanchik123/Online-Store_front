package kg.kurulush.store;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Обновление самого APK с сервера магазина. Нужно, только когда изменилась
 * Android-часть; интерфейс обновляет @capgo/capacitor-updater без установки.
 * Скачанный файл отдаём системному установщику: он спросит подтверждение (а в
 * первый раз — разрешение ставить приложения из этого источника) и сам
 * проверит, что подпись та же, что у установленного приложения.
 */
@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {

    private static final String APK_MIME = "application/vnd.android.package-archive";

    private final AtomicBoolean busy = new AtomicBoolean(false);

    /**
     * Разрешение на установку есть только в сборке, которую раздаём сами
     * (src/debug/AndroidManifest.xml). Google Play запрещает приложению
     * обновлять себя в обход магазина — там плагин молчит.
     */
    @PluginMethod
    public void isSupported(PluginCall call) {
        boolean supported = false;
        try {
            PackageInfo info = getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), PackageManager.GET_PERMISSIONS);
            supported = info.requestedPermissions != null
                && Arrays.asList(info.requestedPermissions).contains(Manifest.permission.REQUEST_INSTALL_PACKAGES);
        } catch (PackageManager.NameNotFoundException ignored) {}
        JSObject result = new JSObject();
        result.put("supported", supported);
        call.resolve(result);
    }

    /** Скачать APK (события progress: percent), сверить SHA-256 и открыть установщик. */
    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url");
        String sha256 = call.getString("sha256");
        String allowedPrefix = getConfig().getString("allowedPrefix", "");
        if (url == null || sha256 == null || allowedPrefix.isEmpty() || !url.startsWith(allowedPrefix)) {
            call.reject("Неверный адрес обновления");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("Обновление уже скачивается");
            return;
        }
        new Thread(() -> {
            try {
                File apk = new File(getContext().getCacheDir(), "app-update.apk");
                // Прошлая попытка могла остановиться на подтверждении установки
                if (!apk.isFile() || !sha256.equalsIgnoreCase(sha256Of(apk))) {
                    download(url, apk);
                    if (!sha256.equalsIgnoreCase(sha256Of(apk))) {
                        apk.delete();
                        throw new IOException("файл скачался с ошибкой");
                    }
                }
                openInstaller(apk);
                call.resolve();
            } catch (Exception e) {
                call.reject("Не удалось обновить приложение: " + e.getMessage(), e);
            } finally {
                busy.set(false);
            }
        }).start();
    }

    private void download(String url, File target) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(30_000);
        try {
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                throw new IOException("сервер ответил " + status);
            }
            long total = connection.getContentLengthLong();
            long done = 0;
            int lastPercent = -1;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(target)) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    done += read;
                    int percent = total > 0 ? (int) (done * 100 / total) : 0;
                    if (percent != lastPercent) {
                        lastPercent = percent;
                        JSObject event = new JSObject();
                        event.put("percent", percent);
                        notifyListeners("progress", event);
                    }
                }
            }
        } finally {
            connection.disconnect();
        }
    }

    private void openInstaller(File apk) {
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        getActivity().startActivity(new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, APK_MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }

    private static String sha256Of(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[64 * 1024];
        try (InputStream in = new FileInputStream(file)) {
            int read;
            while ((read = in.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) {
            hex.append(String.format("%02x", b));
        }
        return hex.toString();
    }
}
