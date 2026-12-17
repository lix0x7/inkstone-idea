#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
sdk=${IDE_HOME:-/Applications/IntelliJ IDEA CE.app/Contents}
lib="$sdk/lib"
case $(cat "$sdk/Resources/build.txt") in
  *-252.*) target=252 ;;
  *-26[123].*) target=261 ;;
  *) echo "Unsupported IDE build" >&2; exit 1 ;;
esac
run=$(mktemp -d "$PWD/build/idea-smoke.XXXXXX")
echo "Sandbox: $run"
mkdir -p "$run"/{config/options,system,log,project/.idea,plugins/Inkstone/lib,classes/META-INF}
cp "build/Inkstone-$target.jar" "$run/plugins/Inkstone/lib/inkstone.jar"

# 独立测试插件只安装到本次沙箱，待测 JAR 与发行版一致。
"$sdk/jbr/Contents/Home/bin/javac" -proc:none -encoding UTF-8 -cp "$lib/*:$sdk/plugins/jcef-plugin/lib/modules/*" \
  -d "$run/classes" scripts/smoke/Smoke.java
unzip -p "$run/plugins/Inkstone/lib/inkstone.jar" META-INF/plugin.xml | grep '<depends>' > "$run/deps"
sed "/<name>/r $run/deps" scripts/smoke/plugin.xml > "$run/classes/META-INF/plugin.xml"
jar cf "$run/plugins/inkstone-smoke.jar" -C "$run/classes" .
# 用 CRLF、双下划线与缺少末尾换行的样本检查局部修改是否影响无关源码。
awk 'NR>1{printf "\r\n"} {printf "%s",$0}' > "$run/project/Example.md" <<'MD'
# 离线阅读器设计笔记

本周重点是**本地搜索**。输入关键词后，按 <kbd>Tab</kbd> 切换结果分组。

## 搜索范围

| 内容 | 匹配方式 | 优先级 |
| :--- | :--- | ---: |
| 标题 | 前缀匹配 | 1 |
| 正文 | 分词检索 | 2 |
| 附件 | 文件名匹配 | 3 |

```mermaid
flowchart LR
  A[输入] --> B[检索] --> C[结果]
```

## 发布前检查

- [x] 保留上次阅读位置
- [ ] 验证离线索引更新
- [ ] 测试中英文混排和表情符号 🙂

__附注__：离线时沿用最近一次索引。
<!-- keep -->
MD

# 仅信任刚创建的空测试项目。配置、索引、插件和日志均不与个人 IDE 共享。
cat > "$run/config/options/trusted-paths.xml" <<EOF
<application>
  <component name="Trusted.Paths.Settings">
    <option name="TRUSTED_PATHS"><list><option value="$run/project" /></list></option>
  </component>
</application>
EOF
cat > "$run/idea.vmoptions" <<EOF
-Didea.config.path=$run/config
-Didea.system.path=$run/system
-Didea.plugins.path=$run/plugins
-Didea.log.path=$run/log
-Dinkstone.smoke=$run
EOF
IDEA_VM_OPTIONS="$run/idea.vmoptions" "$sdk/MacOS/idea" "$run/project" > "$run/launch.log" 2>&1 &
pid=$!
echo "Sandbox PID: $pid"
for ((n=0;n<150;n++)); do
  if [[ -e "$run/result.txt" ]]; then
    cat "$run/result.txt"
    wait "$pid"
    grep -q '^PASS' "$run/result.txt"
    exit
  fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 1
done
echo "No result. See $run/launch.log and $run/log/idea.log" >&2
exit 1
