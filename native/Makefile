# Build native macOS voice + CoreAudio loopback helpers (zero third-party deps)
.PHONY: all voice audio clean

all: voice audio

voice:
	swiftc -O voice-ax.swift -o blue-voice-ax

audio:
	mkdir -p blue-audio/BlueAudio.driver/Contents/MacOS
	cp blue-audio/Info.plist blue-audio/BlueAudio.driver/Contents/Info.plist
	clang -bundle -O2 -Wall -Wextra -framework CoreAudio -framework CoreFoundation \
		blue-audio/BlueAudio.c -o blue-audio/BlueAudio.driver/Contents/MacOS/BlueAudio
	codesign --force --sign - blue-audio/BlueAudio.driver

clean:
	rm -rf blue-voice-ax blue-audio/BlueAudio.driver
