#!/bin/bash
# =========================================================================
# Camelot-OS Git Hooks Installation Utility
# Copies enforcement hooks to the local .git/hooks directory.
# =========================================================================

HOOKS_DIR=".git/hooks"
BRANCH_HOOK=".githooks/check-branch-name.sh"
PRE_PUSH_HOOK=".githooks/pre-push"

if [ ! -d ".git" ]; then
    echo "ERROR: This command must be run from the root of a Git repository."
    exit 1
fi

echo "Installing branch naming enforcer and contracts-lock hooks..."

# pre-commit: branch naming policy
cp "$BRANCH_HOOK" "$HOOKS_DIR/pre-commit"
chmod +x "$HOOKS_DIR/pre-commit"

# pre-push: branch naming policy + CONTRACTS.lock drift check
cp "$PRE_PUSH_HOOK" "$HOOKS_DIR/pre-push"
chmod +x "$HOOKS_DIR/pre-push"

echo "Hooks successfully installed into $HOOKS_DIR/"
echo "  - pre-commit hook active (branch naming)"
echo "  - pre-push hook active (branch naming + CONTRACTS.lock)"
