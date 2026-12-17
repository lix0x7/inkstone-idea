package dev.inkstone;

import javax.xml.stream.XMLStreamException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Base64;

public final class GraphExportTest {
    private static final String PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sL/4AAAAASUVORK5CYII=";
    private static final String SVG = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='-8 -8 120 40'>" +
        "<text xml:space='preserve' fill='url(#local)'>录音 &amp; 编辑</text></svg>";

    public static void main(String[] args) throws Exception {
        Path dir = Files.createTempDirectory("inkstone-graph");
        Path png = dir.resolve("diagram.png"), svg = dir.resolve("diagram.svg"), link = dir.resolve("link.svg");
        try {
            GraphExport.write(png, "png", PNG);
            if (!Arrays.equals(Files.readAllBytes(png), Base64.getDecoder().decode(PNG)))
                throw new AssertionError("PNG bytes changed");
            Files.writeString(svg, "old");
            GraphExport.write(svg, "svg", encode(SVG));
            reject(svg, "png", PNG);
            reject(png, "png", encode(SVG));
            reject(svg, "svg", PNG);
            reject(svg, "svg", encode("<?xml-stylesheet href='bad'?>" + SVG));
            reject(svg, "svg", encode("<!DOCTYPE svg SYSTEM 'file:///invalid'>" + SVG));
            for (String node : new String[]{"<script/>", "<foreignObject/>", "<image href='x'/>",
                "<g onclick='bad()'/>", "<style/>", "<path fill='url(https://invalid.example)'/>"}) {
                reject(svg, "svg", encode(SVG.replace("</svg>", node + "</svg>")));
            }
            Files.createSymbolicLink(link, svg);
            reject(link, "svg", encode(SVG.replace("录音", "替换")));
            if (!SVG.equals(Files.readString(svg)) || !Files.isSymbolicLink(link))
                throw new AssertionError("A rejected export changed an existing file");
            System.out.println("Graph export format, replacement, SVG safety and symlink checks passed");
        } finally {
            Files.deleteIfExists(link);
            Files.deleteIfExists(svg);
            Files.deleteIfExists(png);
            Files.deleteIfExists(dir);
        }
    }

    private static String encode(String content) {
        return Base64.getEncoder().encodeToString(content.getBytes(StandardCharsets.UTF_8));
    }

    private static void reject(Path path, String format, String data) throws Exception {
        try {
            GraphExport.write(path, format, data);
            throw new AssertionError("Unexpected export");
        } catch (IOException | XMLStreamException expected) {
            // 被拒绝的导出不能覆盖现有文件。
        }
    }
}
