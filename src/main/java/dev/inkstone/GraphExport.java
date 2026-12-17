package dev.inkstone;

import com.google.gson.JsonObject;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.fileChooser.FileChooserFactory;
import com.intellij.openapi.fileChooser.FileSaverDescriptor;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.ui.Messages;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.vfs.VirtualFile;
import javax.xml.stream.*;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.Base64;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

final class GraphExport {
    private static final Logger LOG = Logger.getInstance(GraphExport.class);
    private static final int LIMIT = 16 * 1024 * 1024;
    private static final Set<String> ELEMENTS = Set.of(("svg g path rect circle ellipse line polyline polygon " +
        "text tspan title desc defs linearGradient stop").split(" "));
    private static final Set<String> ATTRIBUTES = Set.of(("viewBox width height x y dx dy x1 y1 x2 y2 cx cy r rx ry " +
        "d points transform fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-linecap " +
        "stroke-linejoin stroke-dasharray stroke-dashoffset font-family font-size font-weight font-style opacity " +
        "text-anchor dominant-baseline space id offset gradientUnits stop-color stop-opacity color " +
        "stroke-miterlimit clip-rule letter-spacing text-decoration").split(" "));
    private static final Pattern REFERENCE = Pattern.compile("[\\\\;/]|url\\s*\\(", Pattern.CASE_INSENSITIVE);

    // 仅由 IDE 的保存对话框指定路径并确认覆盖，页面没有传入路径或文件名的权限。
    static void save(Project project, VirtualFile file, JsonObject message) {
        String format = message.get("format").getAsString();
        if (!format.equals("png") && !format.equals("svg")) return;
        var descriptor = new FileSaverDescriptor("导出 Mermaid 图表", "", format);
        var dialog = FileChooserFactory.getInstance().createSaveFileDialog(descriptor, project);
        var choice = dialog.save(file.getParent(), "mermaid." + format);
        if (choice == null) return;
        Path path = choice.getFile().toPath();
        var app = ApplicationManager.getApplication();
        app.executeOnPooledThread(() -> {
            try {
                write(path, format, message.get("data").getAsString());
                LocalFileSystem.getInstance().refreshAndFindFileByNioFile(path);
            } catch (IOException | XMLStreamException | RuntimeException e) {
                LOG.warn("Cannot export Mermaid " + format, e);
                app.invokeLater(() -> {
                    if (!project.isDisposed()) Messages.showErrorDialog(project,
                        "请检查文件扩展名（." + format + "）、图片内容和目录权限。", "图表导出失败");
                });
            }
        });
    }

    static void write(Path path, String format, String data) throws IOException, XMLStreamException {
        if (!path.getFileName().toString().toLowerCase(Locale.ROOT).endsWith("." + format) ||
            data.length() > (LIMIT + 2) / 3 * 4) throw new IOException("Invalid file type or length");
        byte[] bytes = Base64.getDecoder().decode(data);
        if (bytes.length > LIMIT || bytes.length < 24) throw new IOException("Invalid image length");
        if (format.equals("svg")) {
            validateSvg(bytes);
        } else {
            ByteBuffer header = ByteBuffer.wrap(bytes);
            int width = header.getInt(16), height = header.getInt(20);
            if (!format.equals("png") || header.getLong() != 0x89504e470d0a1a0aL ||
                header.getLong() != 0x0000000d49484452L || width < 1 || height < 1 ||
                width > 16384 || height > 16384 || (long)width * height > 16_000_000)
                throw new IOException("Invalid PNG header");
        }
        // 同目录写完再替换，避免跟随目标链接或在写入中断时损坏旧文件。
        if (Files.isSymbolicLink(path)) throw new IOException("Symbolic links are not allowed");
        Path temp = Files.createTempFile(path.getParent(), ".inkstone-", ".tmp");
        try {
            Files.write(temp, bytes, LinkOption.NOFOLLOW_LINKS, StandardOpenOption.WRITE);
            Files.move(temp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    // 在宿主侧重新检查 SVG，拒绝活动内容、外部引用和 XML 处理指令。
    private static void validateSvg(byte[] bytes) throws XMLStreamException, IOException {
        if (!"<svg".equals(new String(bytes, 0, 4, StandardCharsets.UTF_8))) throw new IOException("Invalid SVG header");
        XMLInputFactory factory = XMLInputFactory.newDefaultFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        var xml = factory.createXMLStreamReader(new ByteArrayInputStream(bytes), "UTF-8");
        try {
            boolean root = true;
            while (xml.hasNext()) {
                int event = xml.next();
                if (event == XMLStreamConstants.PROCESSING_INSTRUCTION || event == XMLStreamConstants.DTD)
                    throw new IOException("Unsupported XML instruction");
                if (event != XMLStreamConstants.START_ELEMENT) continue;
                if (!"http://www.w3.org/2000/svg".equals(xml.getNamespaceURI()) ||
                    !(root ? "svg".equals(xml.getLocalName()) : ELEMENTS.contains(xml.getLocalName())))
                    throw new IOException("Unsupported SVG element");
                root = false;
                for (int i = 0; i < xml.getAttributeCount(); i++) {
                    String value = xml.getAttributeValue(i);
                    if (!ATTRIBUTES.contains(xml.getAttributeLocalName(i)) ||
                        (REFERENCE.matcher(value).find() && !value.matches("url\\(#[\\w-]+\\)")))
                        throw new IOException("Unsupported SVG attribute");
                }
            }
        } finally {
            xml.close();
        }
    }
}
