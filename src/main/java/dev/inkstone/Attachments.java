package dev.inkstone;

import com.google.gson.JsonObject;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.vfs.VirtualFile;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiConsumer;

final class Attachments {
    private static final Logger LOG = Logger.getInstance(Attachments.class);
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    private final VirtualFile file;
    private final BiConsumer<String, String> reply;

    Attachments(VirtualFile file, BiConsumer<String, String> reply) {
        this.file = file;
        this.reply = reply;
    }

    void save(JsonObject message) {
        String id = message.get("id").getAsString();
        ApplicationManager.getApplication().executeOnPooledThread(() -> {
            String result = "";
            try {
                if (file.isValid() && file.isWritable()) {
                    Path root = file.toNioPath().getParent().toRealPath();
                    Path image = write(root, message.get("data").getAsString());
                    LocalFileSystem.getInstance().refreshAndFindFileByNioFile(image);
                    result = "assets/" + image.getFileName();
                }
            } catch (IOException | RuntimeException e) {
                LOG.warn("Cannot save pasted image for attachment " + id, e);
            }
            String path = result;
            ApplicationManager.getApplication().invokeLater(() -> reply.accept(id, path));
        });
    }

    // 不信任浏览器传入的文件名和 MIME。仅按光栅图片签名生成新文件名。
    static Path write(Path root, String encoded) throws IOException {
        if (encoded.length() > (MAX_BYTES + 2) / 3 * 4) throw new IOException("Image exceeds 8 MiB");
        byte[] bytes = Base64.getDecoder().decode(encoded);
        if (bytes.length < 16 || bytes.length > MAX_BYTES) throw new IOException("Invalid image length");
        String head = new String(bytes, 0, 16, StandardCharsets.ISO_8859_1);
        String ext;
        if (head.startsWith("\u0089PNG\r\n\u001a\n") && head.startsWith("IHDR", 12)) ext = ".png";
        else if (head.startsWith("\u00ff\u00d8\u00ff")) ext = ".jpg";
        else if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) ext = ".gif";
        else if (head.startsWith("RIFF") && head.startsWith("WEBPVP8", 8)) ext = ".webp";
        else if (head.startsWith("ftypavif", 4) || head.startsWith("ftypavis", 4)) ext = ".avif";
        else throw new IOException("Unsupported image signature");

        Path dir = root.resolve("assets");
        Files.createDirectories(dir);
        if (Files.isSymbolicLink(dir) || !dir.toRealPath().equals(dir)) throw new IOException("Unsafe assets directory");
        Path name = Path.of("image-" + UUID.randomUUID() + ext);
        Path target = dir.resolve(name);
        // Unix 下以目录句柄限定写入范围，避免校验后目录被替换为符号链接。
        try (DirectoryStream<Path> listing = Files.newDirectoryStream(root)) {
            if (listing instanceof SecureDirectoryStream<Path> secure) {
                try (var folder = secure.newDirectoryStream(Path.of("assets"), LinkOption.NOFOLLOW_LINKS);
                     SeekableByteChannel out = folder.newByteChannel(name, Set.of(StandardOpenOption.CREATE_NEW,
                         StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS))) {
                    ByteBuffer buffer = ByteBuffer.wrap(bytes);
                    while (buffer.hasRemaining()) out.write(buffer);
                }
            } else {
                Files.write(target, bytes, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
            }
        }
        return target;
    }
}
