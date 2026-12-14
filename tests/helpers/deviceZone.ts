// Jest gives each test file its own copy of process.env, so setting TZ does not move
// the zone the runtime formats in. This stands in for the device zone instead: Intl
// and the Date locale methods use `zone` whenever the caller names no zone, and a
// zone the caller names still wins, so hardcoded zones remain visible to tests.
const RealDateTimeFormat = Intl.DateTimeFormat;
const realMethods = {
  toLocaleString: Date.prototype.toLocaleString,
  toLocaleDateString: Date.prototype.toLocaleDateString,
  toLocaleTimeString: Date.prototype.toLocaleTimeString,
};

export function withDeviceZone<T>(zone: string, fn: () => T): T {
  const withZone = (options?: Intl.DateTimeFormatOptions) => ({ ...options, timeZone: options?.timeZone ?? zone });
  const DateTimeFormat = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales, withZone(options));
  } as unknown as typeof Intl.DateTimeFormat;
  Object.assign(DateTimeFormat, { supportedLocalesOf: RealDateTimeFormat.supportedLocalesOf, prototype: RealDateTimeFormat.prototype });
  Intl.DateTimeFormat = DateTimeFormat;
  for (const [name, method] of Object.entries(realMethods)) {
    (Date.prototype as any)[name] = function (this: Date, locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      return method.call(this, locales, withZone(options));
    };
  }
  try {
    return fn();
  } finally {
    Intl.DateTimeFormat = RealDateTimeFormat;
    Object.assign(Date.prototype, realMethods);
  }
}

// What the real runtime prints for `date` in `zone`, for expected values.
export function formatInZone(zone: string, date: string, options: Intl.DateTimeFormatOptions, method: 'format' | 'toLocaleDateString' | 'toLocaleTimeString' = 'format') {
  return method === 'format'
    ? new RealDateTimeFormat([], { ...options, timeZone: zone }).format(new Date(date))
    : realMethods[method].call(new Date(date), [], { ...options, timeZone: zone });
}
