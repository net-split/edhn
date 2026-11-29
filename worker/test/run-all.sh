#!/bin/sh
set -e
cd "$(dirname "$0")/.."
node test/parse.test.mjs
node test/weather.test.mjs
node --import ./test/mock/register.mjs test/worker.test.mjs > /dev/null && echo "Worker-Test bestanden"
node --import ./test/mock/register.mjs test/history.test.mjs | tail -1
node --import ./test/mock/register.mjs test/ddb-failclosed.test.mjs | tail -1
node --import ./test/mock/register.mjs test/stats.test.mjs | tail -1
node --import ./test/mock/register.mjs test/ddb-typematch.test.mjs | tail -1
