CXX ?= c++
CXXFLAGS ?= -std=c++20 -O2 -Wall -Wextra -Werror
.PHONY: test guard
guard:
	$(CXX) $(CXXFLAGS) native/guard.cpp -lcrypto -o /tmp/camelot-revenant-guard
test: guard
	REVENANT_TEST_GUARD=/tmp/camelot-revenant-guard node --test tests/*.test.mjs
