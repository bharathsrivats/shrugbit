// shrugbit-touchid: the vault's key behind this Mac's fingerprint, held by the Secure Enclave, the chip that never lets a private key out.
//
// The private key is made inside the chip and stays there. What this program hands back is a sealed blob only this one chip can use, and a public
// key. Shrugbit wraps a copy of the vault's data key with a key agreed against that public key. To open the vault the chip must agree again, and it
// does so only after a fingerprint (or, on a Mac with no sensor, the Mac's password). The chip enforces that; this program cannot skip it.
//
//   shrugbit-touchid status              what this Mac has
//   shrugbit-touchid enroll              a new key; prints its sealed blob and public key. Asks for no finger: using it does.
//   shrugbit-touchid derive [--no-prompt] reads {"blob","peer"} on stdin; asks for a finger; prints the agreed secret
//   shrugbit-touchid selftest            reads {"peer"} on stdin: agreement on a throwaway key with no finger, to check the chip from a test
//
// Fail closed: a refusal, a cancel, a timeout or anything unreadable prints nothing on stdout and exits 2.
import Foundation
import CryptoKit
import LocalAuthentication
import Security

func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(2) }
func out(_ o: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: o) else { fail("could not write") }
    FileHandle.standardOutput.write(d)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}
func input() -> [String: String] {
    let d = FileHandle.standardInput.readDataToEndOfFile()
    guard d.count < 16_384, let o = try? JSONSerialization.jsonObject(with: d) as? [String: String] else { fail("unreadable request") }
    return o
}
func b64(_ k: String, _ o: [String: String]) -> Data {
    guard let s = o[k], let d = Data(base64Encoded: s) else { fail("missing \(k)") }
    return d
}
func hasFingerprint() -> Bool {
    let c = LAContext(); var e: NSError?
    return c.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &e) && c.biometryType == .touchID
}
func secret(_ s: SharedSecret) -> String { s.withUnsafeBytes { Data($0).base64EncodedString() } }

let args = CommandLine.arguments
guard args.count >= 2 else { fail("usage: shrugbit-touchid status|enroll|derive|selftest") }

switch args[1] {
case "status":
    out(["enclave": SecureEnclave.isAvailable, "fingerprint": hasFingerprint()])

case "enroll":
    guard SecureEnclave.isAvailable else { fail("this Mac has no Secure Enclave") }
    let finger = hasFingerprint()
    // CurrentSet: adding or removing a fingerprint retires the key, so someone who adds their own finger gets nothing. The passphrase still opens the vault.
    var err: Unmanaged<CFError>?
    let flags: SecAccessControlCreateFlags = finger ? [.privateKeyUsage, .biometryCurrentSet] : [.privateKeyUsage, .userPresence]
    guard let ac = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, &err) else { fail("could not set the rule") }
    guard let key = try? SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: ac) else { fail("the chip did not make a key") }
    out(["blob": key.dataRepresentation.base64EncodedString(), "publicKey": key.publicKey.x963Representation.base64EncodedString(), "guard": finger ? "fingerprint" : "password"])

case "derive":
    let o = input()
    let ctx = LAContext()
    ctx.localizedReason = "open your Shrugbit vault"
    ctx.touchIDAuthenticationAllowableReuseDuration = 0
    if args.contains("--no-prompt") { ctx.interactionNotAllowed = true }
    // Nobody at the Mac: the question goes away and the vault stays shut.
    DispatchQueue.global().asyncAfter(deadline: .now() + 60) { ctx.invalidate(); fail("no answer in time") }
    guard let peer = try? P256.KeyAgreement.PublicKey(x963Representation: b64("peer", o)) else { fail("unreadable public key") }
    guard let key = try? SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: b64("blob", o), authenticationContext: ctx) else { fail("this key does not belong to this Mac") }
    guard let s = try? key.sharedSecretFromKeyAgreement(with: peer) else { fail("refused") }
    out(["secret": secret(s)])

case "selftest":
    let o = input()
    guard SecureEnclave.isAvailable else { fail("this Mac has no Secure Enclave") }
    var err: Unmanaged<CFError>?
    guard let ac = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage], &err),
          let key = try? SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: ac),
          let peer = try? P256.KeyAgreement.PublicKey(x963Representation: b64("peer", o)),
          let s = try? key.sharedSecretFromKeyAgreement(with: peer) else { fail("the chip refused the self-test") }
    out(["secret": secret(s), "publicKey": key.publicKey.x963Representation.base64EncodedString()])

default:
    fail("unknown command")
}
