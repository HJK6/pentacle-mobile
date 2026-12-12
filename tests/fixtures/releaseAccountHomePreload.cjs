'use strict';

// Test-only preload: stands in for the account's password-database home, which the
// release tooling reads instead of HOME. Product code never reads this variable.
const os = require('node:os');

const accountHome = process.env.PENTACLE_TEST_ACCOUNT_HOME;
if (accountHome) {
  const userInfo = os.userInfo;
  os.userInfo = (...args) => ({ ...userInfo(...args), homedir: accountHome });
}
