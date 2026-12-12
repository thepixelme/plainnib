// The MCP endpoint at www.plainnib.com/mcp, set up as site/deploy/vercel.md shows. A project
// installs plainnib and imports it by name; this repository is plainnib, so it imports its own build.
import { createDocsMcpHandler } from '../lib/index.js';

export default createDocsMcpHandler({ site: 'dist' });
