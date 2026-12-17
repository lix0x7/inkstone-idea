#!/bin/bash
set -eu
# 使用已安装的 IntelliJ SDK 和 JBR 编译，避免重复下载 IDE。
sdk=${IDE_HOME:-/Applications/IntelliJ IDEA CE.app/Contents}
mkdir -p build/classes build/Inkstone/lib
"$sdk/jbr/Contents/Home/bin/javac" -proc:none -encoding UTF-8 -classpath "$sdk/lib/*" -d build/classes src/main/java/dev/inkstone/*.java
cp -R src/main/resources/META-INF build/classes/
cp build/inkstone.html build/classes/
cp LICENSE build/NOTICE.txt build/classes/
cd build
for target in 252 261; do
  if [[ $target == 261 ]]; then
    sed -e 's/since-build="252" until-build="253.\*"/since-build="261" until-build="263.*"/' -e '/modules.platform/a\
  <depends>com.intellij.modules.jcef</depends>
' ../src/main/resources/META-INF/plugin.xml > classes/META-INF/plugin.xml
  fi
  jar cf Inkstone/lib/inkstone.jar -C classes .
  zip -q -r "Inkstone-$target.zip" Inkstone
  cp Inkstone/lib/inkstone.jar "Inkstone-$target.jar"
done
