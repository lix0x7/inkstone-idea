#!/bin/bash
set -eu
sdk=${IDE_HOME:-/Applications/IntelliJ IDEA CE.app/Contents}
mkdir -p build/test
"$sdk/jbr/Contents/Home/bin/javac" -proc:none -encoding UTF-8 -classpath "$sdk/lib/*" -d build/test \
  src/main/java/dev/inkstone/Attachments.java src/test/java/dev/inkstone/AttachmentsTest.java \
  src/main/java/dev/inkstone/GraphExport.java src/test/java/dev/inkstone/GraphExportTest.java
"$sdk/jbr/Contents/Home/bin/java" -classpath "$sdk/lib/*:build/test" dev.inkstone.AttachmentsTest
"$sdk/jbr/Contents/Home/bin/java" -classpath "$sdk/lib/*:build/test" dev.inkstone.GraphExportTest
