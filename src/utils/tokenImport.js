export function isDouyinMethod(method) {
  return method === "dyWxQrcode" || method === "dyQrcode";
}

export function isQrMethod(method) {
  return method === "wxQrcode" || isDouyinMethod(method);
}

export function usesBinRefresh(method) {
  return method === "bin" || method === "mobile" || isQrMethod(method);
}

export function canRefreshMethod(method) {
  return (
    method === "url" || method === "wxForceLogout" || usesBinRefresh(method)
  );
}

// Upgrading a manual token prevents cleanup but adds no refresh credential.
export function isPermanentToken(token) {
  return (
    token?.upgradedToPermanent === true || canRefreshMethod(token?.importMethod)
  );
}
