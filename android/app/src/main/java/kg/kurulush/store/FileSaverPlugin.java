package kg.kurulush.store;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Скачивание файлов (накладная PDF, отчёты Excel): WebView сам blob-ссылки
 * не сохраняет. На Android 10+ файл кладётся в «Загрузки» (разрешение не
 * нужно), на более старых — во временную папку приложения. После этого файл
 * открывается подходящей программой, а если такой нет — меню «Поделиться».
 */
@CapacitorPlugin(name = "FileSaver")
public class FileSaverPlugin extends Plugin {

    @PluginMethod
    public void saveAndOpen(PluginCall call) {
        String data = call.getString("data");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        if (data == null || fileName == null) {
            call.reject("Нет данных или имени файла");
            return;
        }
        String safeName = fileName.replaceAll("[\\\\/:*?\"<>|]", "_");

        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            boolean inDownloads = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
            Uri uri = inDownloads ? saveToDownloads(bytes, safeName, mimeType) : saveToCache(bytes, safeName);
            boolean opened = open(uri, safeName, mimeType);
            if (!opened && !inDownloads) {
                call.reject("На телефоне нет программы, чтобы открыть файл");
                return;
            }
            JSObject result = new JSObject();
            result.put("saved", inDownloads);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Не удалось сохранить файл: " + e.getMessage(), e);
        }
    }

    private Uri saveToDownloads(byte[] bytes, String name, String mimeType) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);

        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) {
            throw new IOException("нет доступа к «Загрузкам»");
        }
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) {
                throw new IOException("файл не открылся на запись");
            }
            out.write(bytes);
        } catch (IOException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
        values.clear();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(uri, values, null, null);
        return uri;
    }

    private Uri saveToCache(byte[] bytes, String name) throws IOException {
        Context context = getContext();
        File dir = new File(context.getCacheDir(), "downloads");
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("не удалось создать папку");
        }
        File file = new File(dir, name);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        return FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
    }

    private boolean open(Uri uri, String name, String mimeType) {
        Intent view = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, mimeType)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            getActivity().startActivity(view);
            return true;
        } catch (ActivityNotFoundException noViewer) {
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType(mimeType)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(name, uri));
            try {
                getActivity().startActivity(
                    Intent.createChooser(send, name).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                return true;
            } catch (ActivityNotFoundException noTarget) {
                return false;
            }
        }
    }
}
