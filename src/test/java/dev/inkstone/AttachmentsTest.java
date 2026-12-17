package dev.inkstone;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Base64;

public final class AttachmentsTest {
    private static final String PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sL/4AAAAASUVORK5CYII=";

    public static void main(String[] args) throws IOException {
        Path base = Files.createTempDirectory("inkstone-images").toRealPath();
        Path root = Files.createDirectory(base.resolve("notes"));
        Path dir = root.resolve("assets");
        try {
            var a = Attachments.write(root, PNG);
            var b = Attachments.write(root, PNG);
            if (!a.getParent().equals(dir) || !a.toString().endsWith(".png") || a.equals(b)
                || !Arrays.equals(Files.readAllBytes(a), Base64.getDecoder().decode(PNG))) {
                throw new AssertionError("Image bytes, directory or unique name changed");
            }
            Files.delete(a);
            Files.delete(b);
            Files.delete(dir);
            reject(root, Base64.getEncoder().encodeToString("<script>bad()</script>".getBytes()));
            reject(root, "A".repeat(12 * 1024 * 1024));
            Files.createSymbolicLink(dir, base);
            reject(root, PNG);
            System.out.println("Image signature, bytes, collision, size and symlink checks passed");
        } finally {
            Files.deleteIfExists(dir);
            Files.deleteIfExists(root);
            Files.deleteIfExists(base);
        }
    }

    private static void reject(Path root, String payload) {
        try {
            Attachments.write(root, payload);
            throw new AssertionError("Unexpected write");
        } catch (IOException expected) {
            // 文件校验应拒绝该输入。
        }
    }
}
