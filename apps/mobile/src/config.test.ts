// The API URL guard parses the host instead of substring-matching it.
import { describe, expect, it } from "@jest/globals";
import { apiUrlProblem, isPrivateHost } from "./config";

describe("isPrivateHost", () => {
  it("accepts loopback, emulator host and RFC 1918 ranges", () => {
    for (const h of ["localhost", "127.0.0.1", "10.0.2.2", "172.16.0.1", "172.31.255.255", "192.168.1.20", "[::1]"]) {
      expect(isPrivateHost(h)).toBe(true);
    }
  });

  it("rejects public hosts that merely contain a private-looking substring", () => {
    for (const h of ["api10.example.com", "172.32.0.1", "8.8.8.8", "10.example.com", "192.169.0.1", "999.1.1.1"]) {
      expect(isPrivateHost(h)).toBe(false);
    }
  });
});

describe("apiUrlProblem", () => {
  it("allows https everywhere", () => {
    expect(apiUrlProblem("https://safetrack.onrender.com", false)).toBeNull();
    expect(apiUrlProblem("https://safetrack.onrender.com", true)).toBeNull();
  });

  it("refuses any http: in a release build, even to localhost", () => {
    expect(apiUrlProblem("http://localhost:3000", false)).not.toBeNull();
    expect(apiUrlProblem("http://api10.example.com", false)).not.toBeNull();
  });

  it("allows http: to private hosts only in dev", () => {
    expect(apiUrlProblem("http://localhost:3000", true)).toBeNull();
    expect(apiUrlProblem("http://10.0.2.2:3000/", true)).toBeNull();
    expect(apiUrlProblem("http://user@api10.example.com:3000", true)).not.toBeNull();
    expect(apiUrlProblem("http://10.0.0.1.evil.com", true)).not.toBeNull();
  });

  it("rejects garbage and other protocols", () => {
    expect(apiUrlProblem("not a url", true)).not.toBeNull();
    expect(apiUrlProblem("ftp://localhost", true)).not.toBeNull();
  });
});
