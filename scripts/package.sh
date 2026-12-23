#!/bin/bash
set -euo pipefail
# 使用已安装的 IntelliJ SDK 和 JBR 编译，避免重复下载 IDE。
sdk=${IDE_HOME:-/Applications/IntelliJ IDEA CE.app/Contents}
mkdir -p build
stage=$(mktemp -d "$PWD/build/package.XXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/classes" "$stage/Inkstone/lib"
"$sdk/jbr/Contents/Home/bin/javac" -proc:none -encoding UTF-8 -classpath "$sdk/lib/*" -d "$stage/classes" src/main/java/dev/inkstone/*.java
cp -R src/main/resources/META-INF "$stage/classes/"
cp build/inkstone.html LICENSE build/NOTICE.txt "$stage/classes/"

# 同一插件的两个兼容范围必须使用不同版本。252 沿用描述文件版本，261 使用 npm 版本。
version=$(node -p "require('./package.json').version")
descriptor="$PWD/src/main/resources/META-INF/plugin.xml"
if grep -Fq "<version>$version</version>" "$descriptor"; then
  echo "Use distinct plugin versions for the two IDE ranges" >&2
  exit 1
fi
cd "$stage"
for target in 252 261; do
  if [[ $target == 261 ]]; then
    sed -e "s|<version>.*</version>|<version>$version</version>|" \
      -e 's/since-build="252" until-build="253.\*"/since-build="261" until-build="263.*"/' \
      -e '/modules.platform/a\
  <depends>com.intellij.modules.jcef</depends>
' "$descriptor" > classes/META-INF/plugin.xml
  fi
  jar cf Inkstone/lib/inkstone.jar -C classes .
  zip -q -r "Inkstone-$target.zip" Inkstone
  mv "Inkstone-$target.zip" ../
  cp Inkstone/lib/inkstone.jar "../Inkstone-$target.jar"
done
