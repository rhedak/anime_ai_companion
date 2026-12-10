#!/bin/sh
# take-download.sh <target.jpeg> <width>x<height>: move the Gemini download of the last two minutes with that size to <target.jpeg>.
# The size and the "exactly one" rule keep it from taking a picture someone else downloaded from Gemini at the same moment.
[ -n "$1" ] && [ -n "$2" ] || { echo "usage: take-download.sh <target.jpeg> <width>x<height>, e.g. 1752x2336 for 3:4"; exit 2; }
[ -e "$1" ] && { echo "$1 is already there"; exit 1; }
found=""
count=0
for f in $(find "$HOME/Downloads" -maxdepth 1 -name 'Gemini_Generated_Image_*' -mmin -2); do
  size=$(sips -g pixelWidth -g pixelHeight "$f" | awk '/pixelWidth/ {w=$2} /pixelHeight/ {h=$2} END {print w "x" h}')
  if [ "$size" = "$2" ]; then found=$f; count=$((count + 1)); else echo "left alone, it is $size: $f"; fi
done
[ "$count" -eq 0 ] && { echo "NOT FOUND (wait a few seconds if the download is still running)"; exit 1; }
[ "$count" -gt 1 ] && { echo "SEVERAL downloads of that size; look at them and move the right one by hand"; exit 1; }
mkdir -p "$(dirname "$1")" && mv "$found" "$1" && echo "$1 ($2)"
