declare module 'newrelic' {
  export function recordMetric(name: string, value: number): void;
  export function setTransactionName(name: string): void;
  export function addCustomAttribute(key: string, value: string | number | boolean): void;
  export function recordCustomEvent(eventType: string, attributes: Record<string, unknown>): void;
  export function noticeError(error: Error, customAttributes?: Record<string, unknown>): void;
}
