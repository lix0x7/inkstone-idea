package dev.inkstone.smoke;

import com.google.gson.*;
import com.intellij.ide.util.PropertiesComponent;
import com.intellij.openapi.application.ApplicationInfo;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.command.undo.UndoManager;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.fileEditor.*;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.startup.StartupActivity;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.ui.jcef.JBCefBrowser;
import org.cef.browser.CefDevToolsClient;

import java.awt.event.MouseWheelEvent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.Arrays;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;

public final class Smoke implements StartupActivity.DumbAware {
    private final StringBuilder log = new StringBuilder();
    private final Gson gson = new Gson();
    private CefDevToolsClient client;
    private Document doc;
    private FileEditor editor;

    // 路径校验避免测试操作触达用户的 IDE 或项目。
    @Override public void runActivity(Project project) {
        String root = System.getProperty("inkstone.smoke");
        if (root == null || !(root + "/project").equals(project.getBasePath())
            || !(root + "/config").equals(PathManager.getConfigPath())
            || !(root + "/system").equals(PathManager.getSystemPath())) return;
        var app = ApplicationManager.getApplication();
        app.executeOnPooledThread(() -> {
            Path dir = Path.of(root);
            try {
                log.append(ApplicationInfo.getInstance().getBuild()).append('\n');
                run(project, dir);
                log.append("PASS\n");
            } catch (Throwable error) {
                error.printStackTrace();
                log.append("FAIL: ").append(error).append('\n');
            } finally {
                try {
                    Path report = Files.writeString(dir.resolve("result.tmp"), log);
                    Files.move(report, dir.resolve("result.txt"));
                } catch (Exception ex) { ex.printStackTrace(); }
                app.invokeLater(() -> app.exit(true, true, false));
            }
        });
    }

    private JBCefBrowser browserOf(FileEditor target) throws Exception {
        var field = target.getClass().getDeclaredField("browser");
        field.setAccessible(true);
        return (JBCefBrowser) field.get(target);
    }

    private void connect(FileEditor target) throws Exception {
        await("JCEF created", () -> {
            var current = browserOf(target);
            return current != null && current.isCefBrowserCreated();
        });
        var browser = browserOf(target);
        client = browser.getCefBrowser().getDevToolsClient();
        // 浏览器创建后先有一个空白页，异步加载编辑器时该页的执行上下文会被销毁。
        await("Page loaded", () -> {
            try { return js("document.readyState === 'complete' && !!window.inkView").getAsBoolean(); }
            catch (ExecutionException ex) {
                if (ex.getMessage().contains("Inspected target navigated or closed")) return false;
                throw ex;
            }
        });
    }

    private void run(Project project, Path dir) throws Exception {
        Path path = dir.resolve("project/Example.md");
        String bytes = Files.readString(path);
        String original = bytes.replace("\r\n", "\n");
        var file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(path);
        var app = ApplicationManager.getApplication();
        var manager = FileEditorManager.getInstance(project);
        var files = FileDocumentManager.getInstance();
        app.invokeAndWait(() -> {
            manager.openFile(file, true);
            editor = manager.getSelectedEditor(file);
            doc = files.getDocument(file);
        });
        log.append("Default editor: ").append(editor.getClass().getName()).append('\n');
        connect(editor);
        verify("Initial source", original);
        check(!editor.isModified() && bytes.equals(Files.readString(path)), "No changes on open");
        await("Table rendered", () -> js("!!document.querySelector('#editor table')").getAsBoolean());
        await("Mermaid rendered", () -> js("document.querySelector('#editor .ink-graph')?.naturalWidth > 0").getAsBoolean());
        capture(dir, "write");
        click("#editor .ink-graph");
        await("Mermaid viewer", () -> js("!!document.querySelector('dialog.graph-viewer[open]')").getAsBoolean());
        click(".graph-viewer [aria-label=放大]");
        check(js("parseInt(document.querySelector('.graph-scale').value) > 110").getAsBoolean(), "Zoom Mermaid");
        click(".graph-viewer [aria-label=关闭]");
        verify("Viewing a diagram preserves source", original);
        verifyFormatting(project, original);

        // 通过当前 JCEF 实例的输入通道编辑，校验整个文档，包含未知标记和末尾换行。
        int caret = original.indexOf("搜索");
        js("inkView.focus(); inkView.dispatch({selection:{anchor:" + caret + "}}); true");
        call("Input.imeSetComposition", "{\"text\":\"quanwen\",\"selectionStart\":7,\"selectionEnd\":7}");
        await("Chromium IME composition", () -> js("inkView.composing").getAsBoolean());
        call("Input.insertText", "{\"text\":\"全文\"}");
        String edited = original.replace("本地搜索", "本地全文搜索");
        String saved = bytes.replace("本地搜索", "本地全文搜索");
        verify("Input inside bold", edited);
        js("hostPost({type:'save'}); true");
        await("IDE save, CRLF and no final line break preserved", () -> saved.equals(Files.readString(path)));
        var undo = UndoManager.getInstance(project);
        app.invokeAndWait(() -> undo.undo(editor));
        verify("IDE undo", original);
        app.invokeAndWait(() -> undo.redo(editor));
        verify("IDE redo", edited);
        app.invokeAndWait(() -> files.saveDocument(doc));
        check(saved.equals(Files.readString(path)), "Saved after redo");

        // 在沙箱内从磁盘刷新，确认另一端的变更能完整传回页面。
        String refreshed = edited + "\n磁盘更新\n";
        String external = saved + "\r\n磁盘更新\r\n";
        Files.writeString(path, external);
        file.refresh(false, false);
        verify("External reload", refreshed);
        for (String mode : new String[]{"live", "source", "split", "write"}) {
            click("nav [data-mode=" + mode + "]");
            check(js("document.body.dataset.mode === '" + mode + "'").getAsBoolean(), "Clicked " + mode);
            verify("Mode " + mode, refreshed);
            if ("split".equals(mode)) {
                await("HTML preview", () -> js("document.querySelector('article kbd')?.textContent === 'Tab'").getAsBoolean());
                capture(dir, "split");
            }
        }
        check(external.equals(Files.readString(path)), "Unchanged bytes after mode switches");
        // 切回书写模式后，等待复选框上方的图表完成布局再计算点击坐标。
        await("Diagram restored", () -> js("document.querySelector('#editor .ink-graph')?.naturalWidth > 0").getAsBoolean());
        js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
        click("#editor input[type=checkbox]");
        verify("Task toggled", refreshed.replace("[x]", "[ ]"));
        js("hostPost({type:'undo'}); true");
        verify("Undo from WebView", refreshed);

        // 事件仅发给测试页面，不读取或覆盖系统剪贴板。
        String encoded = js("""
            (() => {
              const canvas = document.createElement('canvas')
              canvas.width = canvas.height = 3
              const data = canvas.toDataURL('image/png').split(',')[1]
              const clipboardData = new DataTransfer()
              const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
              clipboardData.items.add(new File([bytes], 'example.png', {type:'image/png'}))
              inkView.focus()
              inkView.dispatch({selection:{anchor:inkView.state.doc.length}})
              inkView.contentDOM.dispatchEvent(new ClipboardEvent('paste', {bubbles:true,cancelable:true,clipboardData}))
              return data
            })()
            """).getAsString();
        await("Paste notification", () -> doc.getText().contains("![](assets/image-"));
        try (var assets = Files.list(path.getParent().resolve("assets"))) {
            var list = assets.toList();
            check(list.size() == 1 && Arrays.equals(Files.readAllBytes(list.getFirst()),
                Base64.getDecoder().decode(encoded)), "Attachment bytes");
            verify("Relative attachment link", refreshed + "![](assets/" + list.getFirst().getFileName() + ")");
        }
        js("hostPost({type:'undo'}); true");
        verify("Undo attachment", refreshed);
        app.invokeAndWait(() -> files.saveDocument(doc));
        verifyOutline(project, dir);
        verify("Outline changes preserve original document", refreshed);
        check(external.equals(Files.readString(path)), "Final disk content");

        for (int bytesCount : new int[]{102400,1048576,10485760}) {
            benchmark(project, dir, bytesCount);
        }
        app.invokeAndWait(() -> manager.openFile(file, true));
        connect(editor);
        // 选择的编辑器、文档和光标位置均需匹配，防止跳转仅打开标签。
        js("hostPost({type:'native',offset:3}); true");
        await("Native editor and caret offset 3", () -> {
            var result = new boolean[1];
            app.invokeAndWait(() -> {
                var selected = manager.getSelectedEditor(file);
                var text = manager.getSelectedTextEditor();
                result[0] = selected != null && selected != editor && text != null
                    && text.getDocument() == doc && text.getCaretModel().getOffset() == 3;
                if (result[0]) log.append("Native class: ").append(selected.getClass().getName()).append('\n');
            });
            return result[0];
        });
        app.invokeAndWait(() -> manager.closeFile(file));
        verifyTabRelease(manager, dir);
    }

    // 让六个标签逐个完成加载，确保后台标签释放浏览器，最后一个标签关闭后也释放共享页面。
    private void verifyTabRelease(FileEditorManager manager, Path dir) throws Exception {
        var app = ApplicationManager.getApplication();
        var tabs = new FileEditor[6];
        for (int i = 0; i < tabs.length; i++) {
            int index = i;
            String text = "# Note " + i + "\n";
            var path = Files.writeString(dir.resolve("project/Note" + i + ".md"), text);
            var file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(path);
            app.invokeAndWait(() -> {
                manager.openFile(file, true);
                tabs[index] = manager.getSelectedEditor(file);
                doc = FileDocumentManager.getInstance().getDocument(file);
            });
            connect(tabs[i]);
            verify("Loaded tab " + i, text);
        }
        await("Only the visible browser remains across six tabs", () -> {
            for (int i = 0; i < tabs.length - 1; i++) {
                if (browserOf(tabs[i]) != null) return false;
            }
            return browserOf(tabs[tabs.length - 1]) != null;
        });
        app.invokeAndWait(() -> {
            for (var tab : tabs) manager.closeFile(tab.getFile());
        });
        var page = editor.getClass().getClassLoader().loadClass("dev.inkstone.InkstonePage").getDeclaredField("page");
        page.setAccessible(true);
        await("Closing all tabs releases browsers and shared HTML", () -> {
            for (var tab : tabs) if (browserOf(tab) != null) return false;
            return page.get(null) == null;
        });
    }

    // 点击真正的悬浮栏按钮，然后交替走页面快捷键和 IDE 撤销栈，核对源码与反向选区。
    private void verifyFormatting(Project project, String original) throws Exception {
        var manager = UndoManager.getInstance(project);
        var app = ApplicationManager.getApplication();
        String word = "输入关键词";
        int start = original.indexOf(word);
        js("inkView.focus();inkView.dispatch({selection:{anchor:" + (start + word.length())
            + ",head:" + start + "}});true");
        String struck = original.replace(word, "~~" + word + "~~");
        String both = original.replace(word, "~~==" + word + "==~~");
        for (String action : new String[]{"strike", "highlight"}) {
            String button = "#bar [data-act=" + action + "]";
            await("Format bar " + action, () -> js("!!document.querySelector('" + button + "')?.offsetWidth").getAsBoolean());
            click(button);
            verify(action, action.equals("strike") ? struck : both);
        }
        formatKey(false);
        verify("Shortcut undoes only highlight", struck);
        checkRange(start + 2, word);
        app.invokeAndWait(() -> manager.undo(editor));
        verify("IDE undoes strike", original);
        checkRange(start, word);
        formatKey(true);
        verify("Shortcut redoes only strike", struck);
        checkRange(start + 2, word);
        app.invokeAndWait(() -> manager.redo(editor));
        verify("IDE redoes highlight", both);
        checkRange(start + 4, word);
        await("Restored format bar", () -> js("!!document.querySelector('#bar [data-act=strike]')?.offsetWidth").getAsBoolean());
        click("#bar [data-act=strike]");
        verify("Remove outer strike only", original.replace(word, "==" + word + "=="));
        checkRange(start + 2, word);
        js("inkView.dispatch({selection:{anchor:0}});true");
        formatKey(false);
        verify("Restore both strike delimiters in one undo", both);
        checkRange(start + 4, word);
        formatKey(false);
        formatKey(false);
        verify("Undo both formats", original);
        checkRange(start, word);
    }

    private void formatKey(boolean redo) throws Exception {
        for (String type : new String[]{"rawKeyDown", "keyUp"}) {
            call("Input.dispatchKeyEvent", "{\"type\":\"" + type + "\",\"code\":\"KeyZ\",\"key\":\""
                + (redo ? "Z" : "z") + "\",\"windowsVirtualKeyCode\":90,\"modifiers\":" + (redo ? 12 : 4) + "}");
        }
    }

    private void checkRange(int start, String word) throws Exception {
        var actual = js("(()=>{const s=inkView.state.selection.main;return [s.from,s.to,s.head,s.anchor]})()");
        int end = start + word.length();
        check(actual.equals(gson.toJsonTree(new int[]{start,end,start,end})), "Reversed selection " + actual);
    }

    // 两个真实编辑器共享大纲开关，各自的标题和 Markdown 正文互不影响。
    private void verifyOutline(Project project, Path dir) throws Exception {
        var prefs = PropertiesComponent.getInstance();
        String toggle = "button[data-act=outline]";
        String hidden = "document.querySelector('aside').hidden && !!document.querySelector('[data-act=outline][aria-pressed=false]')";
        check(js(hidden).getAsBoolean(), "Outline starts hidden");
        click(toggle);
        await("Outline enabled globally", () -> prefs.getBoolean("dev.inkstone.outline", false)
            && js("!!document.querySelector('aside:not([hidden]) button')").getAsBoolean());

        String content = "# 第二份文档\n\n正文\n";
        Path path = Files.writeString(dir.resolve("project/Outline.md"), content);
        var file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(path);
        var app = ApplicationManager.getApplication();
        var manager = FileEditorManager.getInstance(project);
        js("inkView.dispatch({selection:{anchor:18,head:9}});true");
        var second = new FileEditor[1];
        app.invokeAndWait(() -> {
            manager.openFile(file, true);
            second[0] = manager.getSelectedEditor(file);
        });
        try {
            connect(second[0]);
            await("Background editor released its browser", () -> browserOf(editor) == null);
            await("New editor inherits outline with its own headings", () -> js(
                "document.querySelector('aside:not([hidden])')?.textContent === '第二份文档' && "
                + "!!document.querySelector('[data-act=outline][aria-pressed=true]')").getAsBoolean());
            click(toggle);
            await("Outline disabled globally", () -> !prefs.getBoolean("dev.inkstone.outline", false)
                && js(hidden).getAsBoolean());
            check(!second[0].isModified() && content.equals(Files.readString(path))
                && content.equals(js("inkView.state.doc.toString()").getAsString()), "Second document unchanged");
        } finally {
            app.invokeAndWait(() -> manager.closeFile(file));
        }
        connect(editor);
        check(js("inkView.state.selection.main.anchor===18 && inkView.state.selection.main.head===9").getAsBoolean(),
            "Restored selection after sleep");
        await("Existing editor follows outline change", () -> js(hidden).getAsBoolean());
    }

    // 从沙箱编辑器的 AWT 组件发送精确位移，覆盖 JCEF 转换、细滚动和方向反转。
    private void verifyScroll(FileEditor target) throws Exception {
        var browser = browserOf(target).getCefBrowser();
        var component = browser.getUIComponent();
        int rate = browser.getWindowlessFrameRate().get(3, TimeUnit.SECONDS);
        check(rate >= 60, "JCEF frame rate limit " + rate);
        js("inkView.scrollDOM.addEventListener('wheel', e => window.blockingWheel = e.cancelable,"
            + "{passive:true, once:true});true");
        int expected = 0;
        for (double step : new double[]{0.2, 2.4, -1.8}) {
            ApplicationManager.getApplication().invokeAndWait(() -> {
                var origin = component.getLocationOnScreen();
                int x = component.getWidth()/2, y = component.getHeight()/2;
                for (int i = 0; i < 10; i++) {
                    component.dispatchEvent(new MouseWheelEvent(component, MouseWheelEvent.MOUSE_WHEEL,
                        System.currentTimeMillis(), 0, x, y, x + origin.x, y + origin.y, 0, false,
                        MouseWheelEvent.WHEEL_UNIT_SCROLL, 1, (int) step, step));
                }
            });
            expected += (int) Math.round(100 * step);
            String at = "Math.abs(inkView.scrollDOM.scrollTop - " + expected + ") <= 1";
            await("Precise scroll to " + expected, () -> js(at).getAsBoolean());
        }
        check(js("window.blockingWheel === false").getAsBoolean(), "Non-blocking wheel input");
    }

    // 从 IDE 打开本地文件计时，到页面文档完整且绘制两帧；每次写入都校验 JVM 文档。
    private void benchmark(Project project, Path dir, int size) throws Exception {
        var app = ApplicationManager.getApplication();
        var manager = FileEditorManager.getInstance(project);
        Path path = dir.resolve("project/Bench" + size + ".md");
        String sample = "## Checkpoint\n\nThe quick brown fox **jumps** over the lazy dog.\n\n";
        String initial = sample.repeat(size / sample.length() + 1).substring(0, size);
        Files.writeString(path, initial);
        var file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(path);
        long started = System.nanoTime();
        var bench = new FileEditor[1];
        app.invokeAndWait(() -> {
            manager.openFile(file, true);
            manager.setSelectedEditor(file, "inkstone-dense");
            bench[0] = manager.getSelectedEditor(file);
            log.append("Large document editors: ").append(Arrays.toString(Arrays.stream(manager.getEditors(file))
                .map(e -> e.getClass().getSimpleName()).toArray())).append('\n');
        });
        try {
            Document target = FileDocumentManager.getInstance().getCachedDocument(file);
            long deadline = started + 25_000_000_000L;
            connect(bench[0]);
            while (true) {
                if (System.nanoTime() > deadline) throw new AssertionError("Loading " + size + " bytes");
                try {
                    if (js("window.inkView?.state.doc.length === " + size).getAsBoolean()) break;
                } catch (ExecutionException e) {
                    if (!e.getMessage().contains("navigated")) throw e;
                }
                Thread.sleep(10);
            }
            js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
            long opened = (System.nanoTime() - started) / 1_000_000;
            if (size == 102400) verifyScroll(bench[0]);
            js("inkView.focus();inkView.dispatch({selection:{anchor:inkView.state.doc.length},scrollIntoView:true});true");
            long[] durations = new long[30];
            for (int i = 0; i < durations.length; i++) {
                long t = System.nanoTime();
                call("Input.insertText", "{\"text\":\"测\"}");
                while (target.getTextLength() != size + i + 1) {
                    if (System.nanoTime() - t > 3_000_000_000L) throw new AssertionError("Input timeout at edit " + i + ", size=" + size);
                    Thread.sleep(1);
                }
                durations[i] = (System.nanoTime() - t) / 1000;
                Thread.sleep(25);
            }
            Arrays.sort(durations);
            check((initial + "测".repeat(durations.length)).contentEquals(target.getImmutableCharSequence()),
                "Full document after 30 end edits, bytes=" + size);
            log.append("BENCH bytes=").append(size).append(" openMs=").append(opened)
                .append(" medianUs=").append(durations[14]).append(" p95Us=").append(durations[28])
                .append(" maxUs=").append(durations[29]).append('\n');
            long burst = System.nanoTime();
            js("""
                (()=>{for(let k=0;k<100;k++){
                  const from=inkView.state.doc.length
                  inkView.dispatch({changes:{from,insert:'甲'},selection:{anchor:from+1},userEvent:'input.type'})
                }
                hostPost({type:'save'});return true})()
                """);
            String expected = initial + "测".repeat(durations.length) + "甲".repeat(100);
            while (Files.size(path) != size + 390 || target.getTextLength()!=expected.length()) {
                if (System.nanoTime() - burst > 15_000_000_000L) throw new AssertionError("Burst/save timeout " + size);
                Thread.sleep(10);
            }
            long cost = (System.nanoTime()-burst)/1_000_000;
            check(expected.equals(Files.readString(path)), "100 queued inserts and save, bytes="+size+" elapsedMs="+cost);
        } finally {
            app.invokeAndWait(() -> manager.closeFile(file));
        }
    }

    private void click(String selector) throws Exception {
        var args = js("(() => {const el=document.querySelector(" + gson.toJson(selector)
            + "); el.scrollIntoView({block:'nearest'}); const r=el.getBoundingClientRect();"
            + "return {x:r.x+r.width/2,y:r.y+r.height/2,button:'left',clickCount:1}})()").getAsJsonObject();
        for (String type : new String[]{"mousePressed", "mouseReleased"}) {
            args.addProperty("type", type);
            call("Input.dispatchMouseEvent", args.toString());
        }
    }

    private void verify(String name, String expected) throws Exception {
        await(name, () -> expected.contentEquals(doc.getImmutableCharSequence())
            && js("window.inkView?.state.doc.toString() === " + gson.toJson(expected)).getAsBoolean());
    }

    private void capture(Path dir, String name) throws Exception {
        js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
        var data = call("Page.captureScreenshot", "{}").get("data").getAsString();
        Files.write(dir.resolve(name + ".png"), Base64.getDecoder().decode(data));
    }

    private JsonElement js(String expression) throws Exception {
        JsonObject args = new JsonObject();
        args.addProperty("expression", expression);
        args.addProperty("returnByValue", true);
        args.addProperty("awaitPromise", true);
        var result = call("Runtime.evaluate", args.toString());
        if (result.has("exceptionDetails")) throw new AssertionError(result);
        return result.getAsJsonObject("result").get("value");
    }

    private JsonObject call(String method, String args) throws Exception {
        String value = client.executeDevToolsMethod(method, args).get(10, TimeUnit.SECONDS);
        return JsonParser.parseString(value).getAsJsonObject();
    }

    private interface Condition { boolean ok() throws Exception; }

    private void await(String name, Condition predicate) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (!predicate.ok()) {
            if (System.nanoTime() >= deadline) throw new AssertionError("Timed out: " + name + ", IDE=" + doc.getText()
                + ", JS=" + js("[document.readyState,location.protocol,typeof window.receive,typeof window.hostPost,window.inkView?.state.doc.length].join(',')"));
            Thread.sleep(100);
        }
        log.append("OK ").append(name).append('\n');
    }

    private void check(boolean success, String name) {
        if (!success) throw new AssertionError(name);
        log.append("OK ").append(name).append('\n');
    }
}
