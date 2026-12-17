Inkstone Markdown
=================

Inkstone is an offline Markdown editor for IntelliJ IDEA. It keeps Markdown as
the editable document and writes changes back through IntelliJ's document and
undo APIs. Its interface is in Simplified Chinese.

.. image:: docs/editor.png
   :alt: Inkstone editing a Chinese field recording plan with tasks, a table, math and a Python code block
   :width: 800

Editing
-------

* **书写** shows formatted text and editable tables. Click a formula, diagram
  or HTML block to edit its source.
* **实时** reveals the syntax on the line under the caret.
* **源码** shows the Markdown source. **分屏** pairs it with a synchronized
  preview. Double-click a preview block to return to the corresponding line.
* Type a slash on an empty line for insert commands. Type
  ``|Name|Value|`` followed by Enter to start a table. Tab moves between cells.
* The preview supports KaTeX, Mermaid, task lists, footnotes, callouts and
  sanitized HTML. Remote images do not load automatically. Dropped or pasted
  images are saved in an adjacent ``assets/`` directory. Undo removes the
  reference and leaves the image on disk.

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
the IDE has remembered a different editor. Choose **在 IDE 中编辑** in the
editor settings to access the native IDE text editor.

Testing and limits
------------------

Run ``npm run e2e`` after packaging to test the editor in a local Chrome
installation. Set ``CHROME`` to the executable if needed. Run
``npm run test:ide`` to launch an isolated IntelliJ instance with a temporary
project. The IDE test targets builds 252 and 261–263. The optional
``npm run test:spec`` downloads the CommonMark and GFM examples on first use
and reports HTML differences under ``build/``.

Inkstone has been tested on macOS with IDEA Community 2025.2 and 2026.3.
For large files it defaults to a simplified source view. Split preview is
limited to 1.5 million UTF-16 code units. Files over 16 MiB use the IDE's
regular editor. Very dense headings can slow down the built-in Markdown
preview, so Inkstone offers its own editor and the native text editor for
those documents. Complex tables and unsupported markup remain editable in
source form.

License
-------

Inkstone is distributed under the `MIT License <LICENSE>`_. Third-party
components retain their respective licenses. The packaged plugin includes
``LICENSE`` and ``NOTICE.txt`` in its JAR.
