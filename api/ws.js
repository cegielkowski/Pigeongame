import { createServer } from 'node:http';
import { attach } from '../server/index.js';

const server = createServer((req, res) => res.writeHead(426).end());
attach(server);

export default server;
