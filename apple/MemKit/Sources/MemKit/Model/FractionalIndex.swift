import Foundation

/// Order keys that match the `fractional-indexing` package the server validates positions with.
/// A key the server can't read is refused, so this follows that package digit for digit rather
/// than using a simpler scheme.
public enum FractionalIndex {
    public struct InvalidKey: Error, Equatable {
        public var key: String
    }

    private static let digits = Array(
        "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
    private static let smallestInteger = "A" + String(repeating: "0", count: 26)

    /// A key that sorts after `a` and before `b`. `nil` stands for the start or the end.
    public static func between(_ a: String?, _ b: String?) throws -> String {
        if let a { try validate(a) }
        if let b { try validate(b) }
        if let a, let b, !Today.precedes(a, b) {
            throw InvalidKey(key: b)
        }
        guard let a else {
            guard let b else { return "a0" }
            let integer = try integerPart(b)
            let fraction = String(b.dropFirst(integer.count))
            if integer == smallestInteger {
                return integer + (try midpoint("", fraction))
            }
            if integer != b {
                return integer
            }
            guard let lower = try decrement(integer) else { throw InvalidKey(key: b) }
            return lower
        }
        let integerA = try integerPart(a)
        let fractionA = String(a.dropFirst(integerA.count))
        guard let b else {
            guard let higher = try increment(integerA) else {
                return integerA + (try midpoint(fractionA, nil))
            }
            return higher
        }
        let integerB = try integerPart(b)
        let fractionB = String(b.dropFirst(integerB.count))
        if integerA == integerB {
            return integerA + (try midpoint(fractionA, fractionB))
        }
        guard let higher = try increment(integerA) else { throw InvalidKey(key: a) }
        if Today.precedes(higher, b) {
            return higher
        }
        return integerA + (try midpoint(fractionA, nil))
    }

    private static func index(_ digit: Character) -> Int {
        digits.firstIndex(of: digit) ?? 0
    }

    private static func midpoint(_ a: String, _ b: String?) throws -> String {
        let zero = digits[0]
        if a.last == zero || b?.last == zero {
            throw InvalidKey(key: b ?? a)
        }
        if let b {
            let aChars = Array(a)
            let bChars = Array(b)
            var shared = 0
            while shared < bChars.count,
                (shared < aChars.count ? aChars[shared] : zero) == bChars[shared]
            {
                shared += 1
            }
            if shared > 0 {
                return String(bChars[..<shared])
                    + (try midpoint(
                        String(aChars.dropFirst(shared)), String(bChars.dropFirst(shared))))
            }
        }
        let digitA = a.first.map(index) ?? 0
        let digitB = b?.first.map(index) ?? digits.count
        if digitB - digitA > 1 {
            // Rounds half up, as the package's Math.round does.
            return String(digits[(digitA + digitB + 1) / 2])
        }
        if let b, b.count > 1 {
            return String(b.prefix(1))
        }
        return String(digits[digitA]) + (try midpoint(String(a.dropFirst()), nil))
    }

    private static func integerLength(_ head: Character) throws -> Int {
        guard let ascii = head.asciiValue else { throw InvalidKey(key: String(head)) }
        switch head {
        case "a"..."z": return Int(ascii) - Int(Character("a").asciiValue!) + 2
        case "A"..."Z": return Int(Character("Z").asciiValue!) - Int(ascii) + 2
        default: throw InvalidKey(key: String(head))
        }
    }

    private static func integerPart(_ key: String) throws -> String {
        guard let head = key.first else { throw InvalidKey(key: key) }
        let length = try integerLength(head)
        guard length <= key.count else { throw InvalidKey(key: key) }
        return String(key.prefix(length))
    }

    private static func validate(_ key: String) throws {
        if key == smallestInteger {
            throw InvalidKey(key: key)
        }
        let integer = try integerPart(key)
        if key.dropFirst(integer.count).last == digits[0] {
            throw InvalidKey(key: key)
        }
    }

    private static func increment(_ integer: String) throws -> String? {
        var chars = Array(integer)
        let head = chars.removeFirst()
        var carry = true
        var position = chars.count - 1
        while carry, position >= 0 {
            let next = index(chars[position]) + 1
            if next == digits.count {
                chars[position] = digits[0]
            } else {
                chars[position] = digits[next]
                carry = false
            }
            position -= 1
        }
        guard carry else { return String(head) + String(chars) }
        if head == "Z" { return "a" + String(digits[0]) }
        if head == "z" { return nil }
        let newHead = Character(UnicodeScalar(head.asciiValue! + 1))
        if newHead > "a" {
            chars.append(digits[0])
        } else {
            chars.removeLast()
        }
        return String(newHead) + String(chars)
    }

    private static func decrement(_ integer: String) throws -> String? {
        var chars = Array(integer)
        let head = chars.removeFirst()
        var borrow = true
        var position = chars.count - 1
        while borrow, position >= 0 {
            let next = index(chars[position]) - 1
            if next == -1 {
                chars[position] = digits[digits.count - 1]
            } else {
                chars[position] = digits[next]
                borrow = false
            }
            position -= 1
        }
        guard borrow else { return String(head) + String(chars) }
        if head == "a" { return "Z" + String(digits[digits.count - 1]) }
        if head == "A" { return nil }
        let newHead = Character(UnicodeScalar(head.asciiValue! - 1))
        if newHead < "Z" {
            chars.append(digits[digits.count - 1])
        } else {
            chars.removeLast()
        }
        return String(newHead) + String(chars)
    }
}
