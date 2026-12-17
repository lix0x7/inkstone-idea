package dev.inkstone;

import com.intellij.openapi.fileEditor.*;
import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.ui.jcef.JBCefApp;
import org.jetbrains.annotations.NotNull;
import java.util.Locale;
import java.util.Set;
import java.io.IOException;
import java.io.InputStream;
import com.intellij.openapi.util.Key;
import com.intellij.openapi.fileEditor.impl.text.TextEditorProvider;

public class InkstoneProvider implements FileEditorProvider, DumbAware {
    private static final Set<String> EXTENSIONS = Set.of("md", "markdown", "mdown", "mkd", "mkdn");

    @Override public boolean accept(@NotNull Project project, @NotNull VirtualFile file) {
        String ext = file.getExtension();
        return ext != null && EXTENSIONS.contains(ext.toLowerCase(Locale.ROOT))
            && file.isInLocalFileSystem() && !file.isDirectory() && file.getLength() <= 16L * 1024 * 1024
            && JBCefApp.isSupported() && dense(file) == (this instanceof Dense);
    }
    @Override public @NotNull FileEditor createEditor(@NotNull Project project, @NotNull VirtualFile file) {
        return new InkstoneEditor(project, file);
    }
    @Override public @NotNull String getEditorTypeId() { return "inkstone"; }
    @Override public @NotNull FileEditorPolicy getPolicy() { return FileEditorPolicy.PLACE_BEFORE_DEFAULT_EDITOR; }

    // 密集标题会让并行的 Markdown 预览长时间持有读锁。按文件版本缓存前 16 KiB 的抽样结果。
    private record Sample(long stamp, boolean dense) {}
    private static final Key<Sample> SAMPLE = Key.create("inkstone.headingDensity");

    private static boolean dense(VirtualFile file) {
        if (file.getLength() < 96 * 1024) return false;
        long stamp = file.getModificationStamp();
        Sample old = file.getUserData(SAMPLE);
        if (old != null && old.stamp() == stamp) return old.dense();
        try (InputStream in = file.getInputStream()) {
            byte[] data = in.readNBytes(16384);
            int count = 0;
            for (int i = 0; i < data.length; i++) {
                if ((i == 0 || data[i - 1] == '\n') && data[i] == '#') {
                    int pos = i + 1;
                    while (pos < data.length && data[pos] == '#') pos++;
                    if (pos < data.length && pos - i <= 6 && data[pos] == ' ') count++;
                }
            }
            boolean dense = count >= 64 && (long)count * file.getLength() >= 1000L * data.length;
            file.putUserData(SAMPLE, new Sample(stamp, dense));
            return dense;
        } catch (IOException e) {
            return false;
        }
    }

    public static class Dense extends InkstoneProvider {
        @Override public @NotNull String getEditorTypeId() { return "inkstone-dense"; }
        @Override public @NotNull FileEditorPolicy getPolicy() { return FileEditorPolicy.HIDE_OTHER_EDITORS; }
    }

    // 密集文档仍保留 IDE 的原生文本能力，避免同时创建第二个 HTML 预览。
    public static final class NativeText extends Dense {
        @Override public @NotNull String getEditorTypeId() { return "inkstone-text"; }
        @Override public @NotNull FileEditor createEditor(@NotNull Project project, @NotNull VirtualFile file) {
            return TextEditorProvider.getInstance().createEditor(project, file);
        }
    }
}
