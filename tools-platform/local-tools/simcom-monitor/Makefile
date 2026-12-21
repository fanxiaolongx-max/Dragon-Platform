build/read-at: read-at.c
	mkdir -p build
	$(CC) -std=c11 -Wall -Wextra -O2 $$($(PKG_CONFIG) --cflags libusb-1.0) $< $$($(PKG_CONFIG) --libs libusb-1.0) -o $@

PKG_CONFIG ?= pkg-config
