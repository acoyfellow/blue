#!/bin/bash
set -e
rm -rf /Library/Audio/Plug-Ins/HAL/BlueAudio.driver
cp -R /Users/jordan/blue/native/blue-audio/BlueAudio.driver /Library/Audio/Plug-Ins/HAL/
chown -R root:wheel /Library/Audio/Plug-Ins/HAL/BlueAudio.driver
killall coreaudiod || true
echo FIFO_DRIVER_INSTALLED
