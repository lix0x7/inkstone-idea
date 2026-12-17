Inkstone Markdown
=================

**English** | `简体中文 <README.zh-CN.rst>`_

Inkstone is an offline Markdown editor for IntelliJ IDEA. It keeps Markdown as
the editable document and writes changes back through IntelliJ's document and
undo APIs. Its interface is in Simplified Chinese.

.. image:: docs/editor.png
   :alt: Inkstone editing a Chinese field recording plan with tasks, a table, math and a Python code block
   :width: 800

Editing
-------

* **书写** (Write) shows formatted text and editable tables. Click a formula or
  HTML block to edit its source.
* **实时** (Live) reveals the syntax on the line under the caret.
* **源码** (Source) shows the Markdown source. **分屏** (Split) pairs it with a synchronized
  preview. Double-click a preview block to return to the corresponding line.
* Type a slash on an empty line for insert commands. Type
  ``|Name|Value|`` followed by Enter to start a table. Tab moves between cells.
* The preview supports KaTeX, Mermaid, task lists, footnotes, callouts and
  sanitized HTML. Remote images do not load automatically.
* Drop or paste PNG, JPEG, GIF, WebP or AVIF images up to 8 MiB each.
  Inkstone saves them in an ``assets/`` directory next to the Markdown file.
  Undo removes the reference and leaves the image on disk.

Mermaid diagrams
----------------

Click a diagram to zoom and pan. Use **Esc** to return to the document.
Wide diagrams use the margins first, then scroll horizontally. Tall diagrams
start collapsed at 65% of the editor height. Select **展开完整图表** to expand one.

Hover over a diagram to edit or copy its source, switch flowchart direction
for viewing, or export SVG or PNG. While editing, the last successful preview
stays visible. Click a syntax error to jump to the affected line.
View settings last for the open document and leave the Markdown unchanged.

Build and install
-----------------

The build scripts target macOS. Use Node.js 25, npm, the JDK ``jar`` tool,
``zip`` and IntelliJ IDEA Community 2025.2 with its bundled JBR 21 SDK.
Set ``IDE_HOME`` to the IDE's Contents directory if it differs from
``/Applications/IntelliJ IDEA CE.app/Contents``.

.. code-block:: bash

   npm ci
   npm run check
   npm test
   npm run test:attachments
   npm run package

Choose one ZIP in **Settings → Plugins → Install Plugin from Disk**.

* IntelliJ IDEA 2025.2–2025.3 uses ``build/Inkstone-252.zip``.
* IntelliJ IDEA 2026.1–2026.3 uses ``build/Inkstone-261.zip``.

The editor requires JCEF. Open a local Markdown file and select Inkstone if
the IDE has remembered a different editor. Choose **显示与排版 → 在 IDE 中编辑**
(Display and typography → Edit in IDE) to open the native IDE text editor.

Testing and limits
------------------

Run ``npm run e2e`` after packaging to test the editor in a local Chrome
installation. Set ``CHROME`` to the executable if needed. Run
``npm run test:ide`` to launch an isolated IntelliJ instance with a temporary
project. The IDE test targets builds 252 and 261–263. The optional
``npm run test:spec`` downloads the CommonMark and GFM examples on first use
and reports HTML differences under ``build/``.

Inkstone has been tested on macOS with IDEA Community 2025.2 and 2026.3.

* Documents over 500,000 UTF-16 code units open in a simplified source view.
  Split preview supports up to 1.5 million UTF-16 code units.
  Files over 16 MiB open in the IDE's regular editor.
* Very dense headings can slow down the IDE's built-in Markdown preview.
  For these documents, use Inkstone or the native text editor.
* Complex tables and unsupported markup remain editable in source form.

License
-------

Inkstone is distributed under the `MIT License <LICENSE>`_. Third-party
components retain their respective licenses. The packaged plugin includes
``LICENSE`` and ``NOTICE.txt`` in its JAR.
