package dev.inkstone;

import com.google.gson.*;
import com.intellij.ide.BrowserUtil;
import com.intellij.ide.util.PropertiesComponent;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.command.WriteCommandAction;
import com.intellij.openapi.command.undo.BasicUndoableAction;
import com.intellij.openapi.command.undo.UndoManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.event.DocumentEvent;
import com.intellij.openapi.editor.event.DocumentListener;
import com.intellij.openapi.fileEditor.*;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.util.Disposer;
import com.intellij.openapi.util.registry.Registry;
import com.intellij.openapi.util.UserDataHolderBase;
import com.intellij.openapi.vfs.*;
import com.intellij.ui.jcef.*;
import com.intellij.util.messages.Topic;
import org.jetbrains.annotations.NotNull;
import javax.swing.*;
import java.awt.BorderLayout;
import java.awt.event.HierarchyEvent;
import java.beans.*;
import java.io.*;
import java.lang.ref.WeakReference;
import java.nio.file.*;
import java.util.*;

final class InkstoneEditor extends UserDataHolderBase implements DocumentsEditor {
    private static final Logger LOG = Logger.getInstance(InkstoneEditor.class);
    private final Project project;
    private final VirtualFile file;
    private final Document doc;
    private final Attachments attachments;
    private static final String PREFS = "dev.inkstone.appearance";
    private static final String OUTLINE = "dev.inkstone.outline";
    private static final Topic<Runnable> OUTLINE_CHANGED =
        Topic.create(OUTLINE, Runnable.class, Topic.BroadcastDirection.NONE);
    private final PropertyChangeSupport events = new PropertyChangeSupport(this);
    private final JPanel panel = new JPanel(new BorderLayout());
    private volatile JBCefBrowser browser;
    private JBCefJSQuery bridge;
    private JsonObject reading;
    private JsonObject restoredSelection;
    private int restoredLength;
    private int visibility;
    private static long lastActivation;
    private final javax.swing.Timer activation = new javax.swing.Timer(80, event -> openBrowser());
    private boolean writing, ready, lastModified;
    private volatile boolean closed;
    private int generation, accepted;
    private long lastEdit;
    private String group;
    private final ArrayDeque<JsonObject> inbox = new ArrayDeque<>();

    InkstoneEditor(Project project, VirtualFile file) {
        this.project = project;
        this.file = file;
        doc = Objects.requireNonNull(FileDocumentManager.getInstance().getDocument(file));
        attachments = new Attachments(file, (id, path) -> {
            if (!closed && file.isValid()) send("attached", "id", id, "path", path);
        });
        lastModified = isModified();
        // 只为实际展示的分栏创建浏览器。切到原生编辑器、关闭分栏同样会触发隐藏。
        panel.setFocusable(true);
        activation.setRepeats(false);
        panel.addHierarchyListener(event -> {
            if ((event.getChangeFlags() & HierarchyEvent.SHOWING_CHANGED) != 0) later(this::visibilityChanged);
        });
        // IDE 撤销、其他编辑器和外部文件刷新都使旧页面版本失效。
        doc.addDocumentListener(new DocumentListener() {
            @Override public void documentChanged(@NotNull DocumentEvent event) {
                if (!writing) {
                    generation++;
                    group = null;
                    if (ready) {
                        int expected = generation;
                        later(() -> { if (generation == expected) snapshot("sync"); });
                    }
                }
                later(InkstoneEditor.this::checkModified);
            }
        }, this);
        var connection = ApplicationManager.getApplication().getMessageBus().connect(this);
        connection.subscribe(FileDocumentManagerListener.TOPIC, new FileDocumentManagerListener() {
            @Override public void beforeDocumentSaving(@NotNull Document saved) {
                if (saved == doc) later(InkstoneEditor.this::checkModified);
            }
        });
        // 同一 IDE 的所有项目共享大纲开关，标题和阅读位置仍由各编辑器维护。
        connection.subscribe(OUTLINE_CHANGED, () -> {
            if (ready && !closed) send("outline", "visible", PropertiesComponent.getInstance().getBoolean(OUTLINE, false));
        });
    }

    private void visibilityChanged() {
        visibility++;
        activation.stop();
        if (!panel.isShowing()) {
            if (ready) send("sleep", "ticket", visibility);
            else releaseBrowser();
            return;
        }
        if (browser != null) return;
        // 连续切换时跳过一闪而过的标签，正常打开与切回不增加等待。
        long now = System.nanoTime();
        if (now - lastActivation < 180_000_000L) activation.start();
        else openBrowser();
        lastActivation = now;
    }

    private void openBrowser() {
        if (closed || !panel.isShowing() || browser != null) return;
        JBCefBrowser current = new JBCefBrowser();
        browser = current;
        current.disableNavigation();
        bridge = JBCefJSQuery.create((JBCefBrowserBase) current);
        bridge.addHandler(raw -> {
            try {
                JsonObject message = JsonParser.parseString(raw).getAsJsonObject();
                synchronized (inbox) {
                    if (browser != current || closed) return null;
                    if (inbox.isEmpty()) later(this::drain);
                    inbox.addLast(message);
                }
            } catch (RuntimeException e) {
                LOG.warn("Invalid Inkstone editor message", e);
            }
            return null;
        });
        InkstonePage.acquire(current, bridge).thenAccept(page -> later(() -> {
            if (browser == current) current.loadHTML(page, InkstonePage.URL);
        })).exceptionally(error -> { LOG.warn("Cannot open Inkstone", error); return null; });
        panel.add(current.getComponent(), BorderLayout.CENTER);
        panel.revalidate();
        if (panel.isFocusOwner()) current.getComponent().requestFocusInWindow();
    }

    private void releaseBrowser() {
        JBCefBrowser current = browser;
        if (current == null) return;
        synchronized (inbox) {
            browser = null;
            inbox.clear();
        }
        ready = false;
        group = null;
        panel.remove(current.getComponent());
        InkstonePage.release(current);
        Disposer.dispose(bridge);
        bridge = null;
        Disposer.dispose(current);
    }

    private void later(Runnable task) {
        ApplicationManager.getApplication().invokeLater(() -> {
            if (!closed && !project.isDisposed() && file.isValid()) task.run();
        });
    }

    private void checkModified() {
        boolean modified = isModified();
        events.firePropertyChange(FileEditor.getPropModified(), lastModified, modified);
        lastModified = modified;
    }

    private void send(String type, Object... fields) {
        if (browser == null) return;
        JsonObject data = new JsonObject();
        data.addProperty("type", type);
        for (int i = 0; i < fields.length; i += 2) {
            String key = (String) fields[i];
            Object value = fields[i+1];
            if (value instanceof JsonElement json) data.add(key, json);
            else if (value instanceof Number n) data.addProperty(key, n);
            else if (value instanceof Boolean b) data.addProperty(key, b);
            else data.addProperty(key, (String) value);
        }
        browser.getCefBrowser().executeJavaScript("window.receive(" + data + ")", "about:blank", 1);
    }

    private void snapshot(String type) {
        JsonObject selection = restoredLength == doc.getTextLength() ? restoredSelection : null;
        restoredSelection = null;
        if (selection != null && reading != null && "init".equals(type)) reading.add("selection", selection);
        send(type, "text", doc.getText(), "reading", "init".equals(type) ? reading : null, "generation", generation, "accepted", accepted,
            "selection", selection,
            "prefs", PropertiesComponent.getInstance().getValue(PREFS, ""),
            "outline", PropertiesComponent.getInstance().getBoolean(OUTLINE, false),
            "dark", !com.intellij.ui.JBColor.isBright(), "readonly", !doc.isWritable() || !file.isWritable(), "name", file.getName());
    }

    // 只合并在等待 EDT 时已经连续到达的相邻插入。保存、撤销与跨选区操作始终保持原顺序。
    private void drain() {
        JsonObject first;
        synchronized (inbox) {
            if (inbox.isEmpty()) return;
            first = inbox.removeFirst();
            if (!inbox.isEmpty() && isInsertion(first)) {
                JsonArray change = first.getAsJsonArray("changes").get(0).getAsJsonArray();
                StringBuilder text = new StringBuilder(change.get(2).getAsString());
                int seq = first.get("seq").getAsInt();
                while (!inbox.isEmpty() && isInsertion(inbox.peekFirst())) {
                    JsonObject next = inbox.peekFirst();
                    JsonArray patch = next.getAsJsonArray("changes").get(0).getAsJsonArray();
                    if (next.get("seq").getAsInt() != seq + 1 ||
                        !next.get("generation").equals(first.get("generation")) ||
                        next.get("length").getAsInt() != first.get("length").getAsInt() + text.length() ||
                        patch.get(0).getAsInt() != change.get(0).getAsInt() + text.length()) break;
                    text.append(patch.get(2).getAsString());
                    inbox.removeFirst();
                    seq++;
                }
                change.set(2, new JsonPrimitive(text.toString()));
                first.addProperty("lastSeq", seq);
            }
            if (!inbox.isEmpty()) later(this::drain);
        }
        handle(first);
    }

    private static boolean isInsertion(JsonObject request) {
        if (!request.get("type").getAsString().equals("edit") || !request.get("typing").getAsBoolean()) return false;
        JsonArray parts = request.getAsJsonArray("changes");
        if (parts.size() != 1) return false;
        JsonArray part = parts.get(0).getAsJsonArray();
        return part.get(0).equals(part.get(1));
    }

    private void handle(JsonObject message) {
        String type = message.get("type").getAsString();
        switch (type) {
            case "ready" -> {
                ready = true;
                snapshot("init");
                // 旧版远程 JCEF 会忽略构造时的帧率参数并限制在 30 帧。只在 IDE 未指定时调整当前页面。
                if (Registry.intValue("ide.browser.jcef.osr.framerate", 0) == 0)
                    browser.getCefBrowser().setWindowlessFrameRate(60);
                if (!panel.isShowing()) send("sleep", "ticket", visibility);
            }
            // 休眠回执与编辑共用 FIFO。仅当当前页面的全部输入都已写入 IDE 后才能释放。
            case "sleep" -> {
                if (panel.isShowing() || message.get("ticket").getAsInt() != visibility) return;
                if (message.get("seq").getAsInt() != accepted) return;
                reading = message.getAsJsonObject("reading");
                releaseBrowser();
            }
            case "edit" -> apply(message);
            case "attach" -> attachments.save(message);
            case "exportGraph" -> GraphExport.save(project, file, message);
            case "outline" -> {
                boolean visible = message.get("visible").getAsBoolean();
                var prefs = PropertiesComponent.getInstance();
                if (prefs.getBoolean(OUTLINE, false) == visible) return;
                prefs.setValue(OUTLINE, visible, false);
                ApplicationManager.getApplication().getMessageBus().syncPublisher(OUTLINE_CHANGED).run();
            }
            case "prefs" -> {
                String value = message.get("value").getAsString();
                if (value.matches("[01]{5}")) PropertiesComponent.getInstance().setValue(PREFS, value);
            }
            case "native" -> {
                int offset = message.get("offset").getAsInt();
                if (offset >= 0 && offset <= doc.getTextLength()) {
                    FileEditorManager.getInstance(project).openTextEditor(new OpenFileDescriptor(project, file, offset), true);
                }
            }
            case "save" -> FileDocumentManager.getInstance().saveDocument(doc);
            case "undo", "redo" -> {
                UndoManager manager = UndoManager.getInstance(project);
                if (type.equals("undo") && manager.isUndoAvailable(this)) manager.undo(this);
                if (type.equals("redo") && manager.isRedoAvailable(this)) manager.redo(this);
            }
            case "image" -> image(message.get("id").getAsString(), message.get("path").getAsString());
            case "open" -> {
                String href = message.get("href").getAsString();
                if (href.matches("(?i)https?://.*")) BrowserUtil.browse(href);
                else ApplicationManager.getApplication().executeOnPooledThread(() -> {
                    try {
                        Path path = resolve(href);
                        if (path == null || !href.matches("(?i).+\\.(md|markdown|mkd|mdown|mkdn)")) return;
                        VirtualFile link = LocalFileSystem.getInstance().findFileByNioFile(path);
                        if (link != null) later(() -> FileEditorManager.getInstance(project).openFile(link, true));
                    } catch (IOException e) { LOG.info("Unavailable Markdown link", e); }
                });
            }
        }
    }

    // 选区跟随同一个 IDE 命令撤销和重做。正文由 IDE 恢复，历史记录不持有编辑器和浏览器。
    private static final class FormatSelection extends BasicUndoableAction {
        private final WeakReference<InkstoneEditor> owner;
        private final JsonObject selections;
        private final int before, after;

        FormatSelection(InkstoneEditor editor, JsonObject selections, int before) {
            super(editor.doc);
            owner = new WeakReference<>(editor);
            this.selections = selections;
            this.before = before;
            after = editor.doc.getTextLength();
        }

        @Override public void undo() { restore("before", before); }
        @Override public void redo() { restore("after", after); }

        private void restore(String key, int length) {
            InkstoneEditor editor = owner.get();
            if (editor == null || editor.closed) return;
            editor.restoredSelection = selections.getAsJsonObject(key);
            editor.restoredLength = length;
        }
    }

    // 同一事务的位置均基于修改前的文档，先完整校验，再从后向前应用。
    private void apply(JsonObject message) {
        int seq = message.get("seq").getAsInt();
        if (message.get("generation").getAsInt() != generation || seq != accepted + 1 ||
            !doc.isWritable() || !file.isWritable() || doc.getTextLength() != message.get("length").getAsInt()) {
            snapshot("sync");
            return;
        }
        JsonArray changes = message.getAsJsonArray("changes");
        int end = 0;
        for (JsonElement item : changes) {
            JsonArray change = item.getAsJsonArray();
            int from = change.get(0).getAsInt(), to = change.get(1).getAsInt();
            if (from < end || from > to || to > doc.getTextLength() || change.get(2).getAsString().contains("\r")) {
                snapshot("sync");
                return;
            }
            end = to;
        }
        long now = System.nanoTime();
        boolean typing = message.get("typing").getAsBoolean();
        if (!typing || group == null || now - lastEdit > 650_000_000L) group = UUID.randomUUID().toString();
        lastEdit = now;
        writing = true;
        try {
            WriteCommandAction.writeCommandAction(project).withName("Edit Markdown").withGroupId(group).run(() -> {
                for (int i = changes.size() - 1; i >= 0; i--) {
                    JsonArray change = changes.get(i).getAsJsonArray();
                    doc.replaceString(change.get(0).getAsInt(), change.get(1).getAsInt(), change.get(2).getAsString());
                }
                if (message.has("format")) {
                    UndoManager.getInstance(project).undoableActionPerformed(
                        new FormatSelection(this, message.getAsJsonObject("format"), message.get("length").getAsInt()));
                }
            });
            accepted = message.has("lastSeq") ? message.get("lastSeq").getAsInt() : seq;
            send("ack", "accepted", accepted);
        } catch (RuntimeException e) {
            LOG.warn("Markdown edit rejected", e);
            generation++;
            snapshot("sync");
        } finally {
            writing = false;
            if (!typing) group = null;
        }
    }

    // 仅解析当前文档目录内的文件，阻止路径穿越和符号链接逃逸。
    private Path resolve(String relative) throws IOException {
        Path root = file.toNioPath().getParent().toRealPath();
        Path local = root.resolve(relative).normalize();
        if (!local.startsWith(root)) return null;
        Path real = local.toRealPath();
        return real.startsWith(root) && Files.isRegularFile(real) ? real : null;
    }

    private void image(String id, String path) {
        JBCefBrowser owner = browser;
        ApplicationManager.getApplication().executeOnPooledThread(() -> {
            if (browser != owner) return;
            String data = "";
            try {
                if (path.matches("(?i).+\\.(png|jpe?g|gif|webp|avif)")) {
                    Path image = resolve(path);
                    if (image != null && Files.size(image) <= 8_388_608) {
                        String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
                        data = "data:image/" + (ext.equals("jpg") ? "jpeg" : ext)
                            + ";base64," + Base64.getEncoder().encodeToString(Files.readAllBytes(image));
                    }
                }
            } catch (IOException | InvalidPathException e) { LOG.debug("Unavailable Markdown image", e); }
            String result = data;
            later(() -> { if (browser == owner) send("image", "id", id, "data", result); });
        });
    }

    @Override public @NotNull Document[] getDocuments() { return new Document[]{doc}; }
    @Override public @NotNull VirtualFile getFile() { return file; }
    @Override public @NotNull JComponent getComponent() { return panel; }
    @Override public JComponent getPreferredFocusedComponent() { return browser == null ? panel : browser.getComponent(); }
    @Override public @NotNull String getName() { return "Inkstone"; }
    @Override public void setState(@NotNull FileEditorState state) {}
    @Override public boolean isModified() { return FileDocumentManager.getInstance().isDocumentUnsaved(doc); }
    @Override public boolean isValid() { return file.isValid() && !closed; }
    @Override public void addPropertyChangeListener(@NotNull PropertyChangeListener l) { events.addPropertyChangeListener(l); }
    @Override public void removePropertyChangeListener(@NotNull PropertyChangeListener l) { events.removePropertyChangeListener(l); }
    @Override public void dispose() {
        closed = true;
        activation.stop();
        releaseBrowser();
    }
}
