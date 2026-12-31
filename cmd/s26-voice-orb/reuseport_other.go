// SPDX-License-Identifier: MIT
//go:build !linux

package main

import (
	"errors"
	"net"
)

var errReusePortUnsupported = errors.New("SO_REUSEPORT is supported on Linux only")

// listenUDPReusePort is not available on this platform; callers fall back to
// one UDP socket served by several reader goroutines.
func listenUDPReusePort(addr string) (net.PacketConn, error) {
	return nil, errReusePortUnsupported
}
