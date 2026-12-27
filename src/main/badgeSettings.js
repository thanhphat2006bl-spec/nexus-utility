const fields = Object.freeze({ variety: 'badgeVariety', time: 'badgeTime' });

function overrides(account) {
  const values = {};
  for (const field of Object.values(fields)) {
    if (typeof account?.[field] === 'boolean') values[field] = account[field];
  }
  return values;
}

function resolve(settings, account) {
  return {
    badgeVariety: (account?.badgeVariety ?? settings?.badgeVariety) === true,
    badgeTime: (account?.badgeTime ?? settings?.badgeTime) === true,
  };
}

module.exports = { fields, overrides, resolve };
