# Build native macOS voice + CoreAudio loopback helpers (zero third-party deps)
.PHONY: all voice audio clean

all: voice play tap audio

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

play: blue-audio-play

blue-audio-play: blue-audio-play.swift
	swiftc -O blue-audio-play.swift -o blue-audio-play

tap: blue-voice-tap

blue-voice-tap: voice-tap.swift
	swiftc -O voice-tap.swift -o blue-voice-tap
