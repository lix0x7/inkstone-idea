package dev.inkstone;

import com.intellij.ui.jcef.JBCefBrowser;
import com.intellij.ui.jcef.JBCefJSQuery;
import org.cef.browser.CefBrowser;
import org.cef.handler.CefLoadHandlerAdapter;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

final class InkstonePage {
    // 使用随机的虚拟地址，不在磁盘写入页面，且只允许该地址建立编辑器桥接。
    static final String URL = "file:///inkstone-" + UUID.randomUUID() + ".html";
    private static CompletableFuture<String> page;
    private static int users;

    // 所有可见编辑器共用只读页面。桥接函数在主框架加载后注入，页面内没有文件和项目数据。
    static CompletableFuture<String> acquire(JBCefBrowser browser, JBCefJSQuery bridge) {
        String channel = bridge.inject("JSON.stringify(message)");
        browser.getJBCefClient().addLoadHandler(new CefLoadHandlerAdapter() {
            @Override public void onLoadingStateChange(CefBrowser cef, boolean loading, boolean back, boolean forward) {
                if (loading) return;
                cef.executeJavaScript("if(location.href === '" + URL + "' && window.receive && !window.hostPost) { window.hostPost = message => {"
                    + channel + "}; window.hostPost({type:'ready'}); }", "about:blank", 1);
            }
        }, browser.getCefBrowser());
        users++;
        if (page == null) page = CompletableFuture.supplyAsync(() -> {
            try (InputStream input = InkstonePage.class.getResourceAsStream("/inkstone.html")) {
                if (input == null) throw new FileNotFoundException("inkstone.html");
                return new String(input.readAllBytes(), StandardCharsets.UTF_8)
                    .replace("INKSTONE_NONCE", UUID.randomUUID().toString());
            } catch (IOException e) { throw new UncheckedIOException(e); }
        });
        return page;
    }

    // 在相同虚拟地址覆盖此浏览器的页面，关闭后不再由 JCEF 持有完整的 HTML。
    static void release(JBCefBrowser browser) {
        if (--users == 0) page = null;
        browser.loadHTML("", URL);
    }
}
