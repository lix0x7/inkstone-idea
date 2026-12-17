package dev.inkstone;

import com.intellij.ui.jcef.JBCefBrowser;
import com.intellij.ui.jcef.JBCefFileSchemeHandlerFactory;
import com.intellij.ui.jcef.JBCefJSQuery;
import org.cef.browser.CefBrowser;
import org.cef.handler.CefLoadHandlerAdapter;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

final class InkstonePage {
    private static CompletableFuture<String> page;
    private static int users;

    // 所有可见编辑器共用只读页面。桥接函数在主框架加载后注入，页面内没有文件和项目数据。
    static CompletableFuture<String> acquire(JBCefBrowser browser, JBCefJSQuery bridge) {
        String channel = bridge.inject("JSON.stringify(message)");
        browser.getJBCefClient().addLoadHandler(new CefLoadHandlerAdapter() {
            @Override public void onLoadingStateChange(CefBrowser cef, boolean loading, boolean back, boolean forward) {
                if (loading) return;
                cef.executeJavaScript("if(location.protocol === 'file:' && window.receive && !window.hostPost) { window.hostPost = message => {"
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

    // loadHTML 的弱键可能在关页后继续存活，仅移除当前组件自己的映射。
    static void release(JBCefBrowser browser) {
        var pages = JBCefFileSchemeHandlerFactory.LOADHTML_REQUEST_MAP;
        synchronized (pages) {
            pages.remove(browser.getCefBrowser());
        }
        if (--users == 0) page = null;
    }
}
