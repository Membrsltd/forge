#!/usr/bin/env bash
# Saves the text read from each after screenshot to after/ocr/<name>.txt.
# The first line is the image's sha256, so a text file cannot outlive the
# image it was read from. The renderer test
# apps/desktop-renderer/test/workshopPrintAndMessages.test.tsx checks these
# files, and reads the images again itself when tesseract is installed.
# Needs tesseract and ImageMagick's convert. Images are read in grey at double
# size, so that small messages in a corner and white text on teal buttons are
# read too.
set -euo pipefail
cd "$(dirname "$0")/after"
mkdir -p ocr
rm -f ocr/*.txt
for png in *.png; do
  {
    echo "sha256 $(sha256sum "$png" | cut -d' ' -f1)"
    convert "$png" -colorspace Gray -resize 200% png:- | tesseract stdin - 2>/dev/null
  } > "ocr/${png%.png}.txt"
done
echo "wrote $(ls ocr/*.txt | wc -l) files"
