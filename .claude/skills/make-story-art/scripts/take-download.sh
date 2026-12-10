#!/bin/sh
# take-download.sh <target.jpeg>: move the Gemini download of the last two minutes to <target.jpeg>.
[ -n "$1" ] || { echo "usage: take-download.sh <target.jpeg>"; exit 2; }
f=$(find "$HOME/Downloads" -maxdepth 1 -name 'Gemini_Generated_Image_*' -mmin -2 | head -1)
[ -n "$f" ] || { echo "NOT FOUND"; exit 1; }
[ -e "$1" ] && { echo "$1 is already there"; exit 1; }
mkdir -p "$(dirname "$1")" && mv "$f" "$1" && sips -g pixelWidth -g pixelHeight "$1" | tail -2
