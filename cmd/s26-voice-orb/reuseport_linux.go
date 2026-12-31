// SPDX-License-Identifier: MIT
//go:build linux

package main

import (
	"context"
	"net"
	"syscall"
)

// soReusePort is SO_REUSEPORT on Linux (asm-generic/socket.h).
const soReusePort = 0x0F

// listenUDPReusePort opens a UDP socket with SO_REUSEPORT so several workers
// can bind the same address, each with its own receive queue.
func listenUDPReusePort(addr string) (net.PacketConn, error) {
	lc := net.ListenConfig{
		Control: func(network, address string, c syscall.RawConn) error {
			var setErr error
			if err := c.Control(func(fd uintptr) {
				setErr = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, soReusePort, 1)
			}); err != nil {
				return err
			}
			return setErr
		},
	}
	return lc.ListenPacket(context.Background(), "udp", addr)
}
