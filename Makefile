# Copyright (C) 2025 Darshan(@thisisthedarshan)
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# Welcome to this Makefile! 🛠️ 
# It's here to automate the tedious, the repetitive, and the utterly boring parts of compiling.
# 
# If it works, I totally meant to do that.  
# If it doesn’t... well, that's what debugging is for. 😅  
# 
# Remember: Tabs are sacred here. Spaces? Blasphemy.  
# Now sit back, type `make`, and watch the magic happen! ✨


# The deprecated ANTLR grammar (src/grammar/antlr/) and its generated parser are
# kept in the tree for reference but no longer generated or built.

all: source

# Cleans the build output
clean:
	rm -fr ./dist/*

distclean: clean
	mkdir -p ./dist

# Builds the Tree-sitter grammar (src/grammar/treesitter/tree-sitter-pss.wasm)
grammar:
	npm run grammar:wasm

# Builds source into dist directory
source:
	mkdir -p dist
	npm run rebuild
	node make-exec.js
