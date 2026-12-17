Inkstone Markdown
=================

`English <README.rst>`_ | **简体中文**

Inkstone 是一款可离线使用的 IntelliJ IDEA Markdown 编辑器，界面为简体中文。
你可以直接在排版后的文档中编辑内容，文件仍以 Markdown 格式保存。
编辑和撤销操作都通过 IntelliJ 的文档接口完成。

.. image:: docs/editor.png
   :alt: 在 Inkstone 中编辑中文外录计划，文档包含任务列表、表格、公式和 Python 代码块
   :width: 800

编辑模式与常用操作
--------------------

* **书写** 模式下可以直接编辑排版后的文字和表格。点击公式或 HTML 块即可修改对应的源码。
* **实时** 模式只在光标所在行显示 Markdown 标记。
* **源码** 模式显示完整的 Markdown 文本。切换到 **分屏** 模式后，源码和预览会同步滚动。双击预览中的内容即可跳转到对应的源码行。
* 在空行输入 ``/`` 打开插入菜单。输入 ``|名称|数值|`` 后按 Enter 创建表格，按 Tab 在单元格之间移动。
* 预览支持 KaTeX 公式、Mermaid 图表、任务列表、脚注、提示块和经过安全过滤的 HTML。编辑器不会自动加载远程图片。
* 可拖入或粘贴 PNG、JPEG、GIF、WebP 和 AVIF 图片，每张最大 8 MiB。
  图片会保存到 Markdown 文件同目录下的 ``assets/`` 文件夹。撤销插入操作只会移除文中的引用，图片文件仍保留在磁盘上。

Mermaid 图表
--------------

单击图表可放大查看，支持缩放和拖动，按 **Esc** 返回原文。
宽图优先利用正文两侧的留白，仍然放不下时可横向滚动。
高度超过编辑区 65% 的图默认折叠，点击 **展开完整图表** 即可展开。

将鼠标移到图表上可以编辑或复制源码、临时切换流程图方向，也可以导出 SVG 或 PNG。
编辑时会保留上一次成功渲染的预览，点击语法错误提示可跳到出错位置。
图表的查看状态在当前文档打开期间保留，不会写入 Markdown。

构建与安装
------------

构建脚本适用于 macOS。请准备 Node.js 25、npm、JDK 的 ``jar`` 工具、``zip`` 和
IntelliJ IDEA Community 2025.2 自带的 JBR 21 SDK。
如果 IDE 的安装路径与 ``/Applications/IntelliJ IDEA CE.app/Contents`` 不同，
请将 ``IDE_HOME`` 设为实际的 ``Contents`` 目录。

.. code-block:: bash

   npm ci
   npm run check
   npm test
   npm run test:attachments
   npm run package

在 **Settings → Plugins → Install Plugin from Disk** 中，按 IDE 版本选择安装包。

* IntelliJ IDEA 2025.2–2025.3 使用 ``build/Inkstone-252.zip``。
* IntelliJ IDEA 2026.1–2026.3 使用 ``build/Inkstone-261.zip``。

Inkstone 需要 JCEF。打开本地 Markdown 文件后，如果 IDE 默认使用其他编辑器，请切换到 Inkstone。
要使用 IDE 原生文本编辑器，请选择 **显示与排版 → 在 IDE 中编辑**。

测试与已知限制
----------------

打包后，运行 ``npm run e2e``，在本机 Chrome 中执行端到端测试。
如需指定浏览器路径，请将 ``CHROME`` 设为 Chrome 可执行文件的路径。
运行 ``npm run test:ide`` 会启动独立的 IntelliJ 实例并打开临时项目，
该测试适用于构建号为 252 和 261–263 的 IDE。
可选的 ``npm run test:spec`` 会在首次运行时下载 CommonMark 和 GFM 示例，
并将 HTML 差异报告写入 ``build/`` 目录。

Inkstone 已在 macOS 上使用 IDEA Community 2025.2 和 2026.3 进行测试。

* 超过 50 万个 UTF-16 代码单元的文档默认以精简源码模式打开。分屏预览上限为 150 万个 UTF-16 代码单元。超过 16 MiB 的文件由 IDE 原生编辑器打开。
* 标题过密可能导致 IDE 内置的 Markdown 预览变慢。这类文档可以使用 Inkstone 或 IDE 原生文本编辑器打开。
* 复杂表格和暂不支持的语法仍可在源码模式下编辑。

许可证
--------

Inkstone 采用 `MIT 许可证 <LICENSE>`_。第三方组件保留各自的许可证。
插件安装包中的 JAR 文件包含 ``LICENSE`` 和 ``NOTICE.txt``。
