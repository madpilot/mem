import Foundation
import Synchronization

#if canImport(JavaScriptCore)
    import JavaScriptCore
#endif

/// A category the parser can match by name.
public struct ParserCategory: Codable, Equatable, Sendable {
    public var id: String
    public var name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// What a recognised token set.
public enum MatchKind: String, Codable, Sendable {
    case category, priority, doDate, deadline
}

/// A token the parser recognised and removed from the title. Offsets count UTF-16 code units,
/// as JavaScript strings do.
public struct ParserMatch: Codable, Equatable, Sendable {
    public var kind: MatchKind
    public var start: Int
    public var end: Int
    public var text: String

    /// Where the match sits in `input`, the text it was parsed from, or `nil` if the offsets
    /// don't fit it, as when the text changed after parsing.
    public func range(in input: String) -> Range<String.Index>? {
        let utf16 = input.utf16
        guard start >= 0, start <= end, end <= utf16.count,
            let lower = utf16.index(utf16.startIndex, offsetBy: start, limitedBy: utf16.endIndex)
                .flatMap({ String.Index($0, within: input) }),
            let upper = utf16.index(utf16.startIndex, offsetBy: end, limitedBy: utf16.endIndex)
                .flatMap({ String.Index($0, within: input) })
        else { return nil }
        return lower..<upper
    }
}

/// The task a line of text describes.
public struct TaskDraft: Codable, Equatable, Sendable {
    /// The text with every applied match removed. Can be empty, which callers must refuse.
    public var title: String
    /// `nil` means the task goes to the Inbox.
    public var categoryId: String?
    public var priority: Int
    public var doDate: TaskDate?
    public var deadline: TaskDate?
    public var matches: [ParserMatch]

    public init(
        title: String, categoryId: String? = nil, priority: Int = 3, doDate: TaskDate? = nil,
        deadline: TaskDate? = nil, matches: [ParserMatch] = []
    ) {
        self.title = title
        self.categoryId = categoryId
        self.priority = priority
        self.doDate = doDate
        self.deadline = deadline
        self.matches = matches
    }
}

public enum TaskParserError: Error, Equatable {
    /// The time zone isn't one the parser knows.
    case unknownTimeZone(String)
    /// The bundled parser failed in a way it shouldn't.
    case failed(String)
}

// watchOS has no JavaScriptCore, so the Watch saves raw text for the server to parse instead.
#if canImport(JavaScriptCore)
    /// Runs the TypeScript parser, bundled as `parser.js`, in JavaScriptCore. One parser for every
    /// client means the phone, the Watch and the server never disagree about what text means.
    public final class TaskParser: Sendable {
        private struct Input: Encodable {
            var text: String
            var now: String
            var tz: String
            var categories: [ParserCategory]
            var skip: [MatchKind]
        }

        private struct Output: Decodable {
            var ok: Bool
            var draft: TaskDraft?
            var error: String?
            var rangeError: Bool?
        }

        // JSContext isn't thread-safe, so every call takes the lock.
        private let context: Mutex<JSContext>

        /// Loads the bundled parser. Throws if the bundle is missing or doesn't define `memParse`.
        public init() throws {
            guard let url = Bundle.module.url(forResource: "parser", withExtension: "js"),
                let source = try? String(contentsOf: url, encoding: .utf8)
            else {
                throw TaskParserError.failed("parser.js is missing from the MemKit bundle.")
            }
            guard let context = JSContext() else {
                throw TaskParserError.failed("JavaScriptCore couldn't create a context.")
            }
            context.evaluateScript(source)
            if let exception = context.exception {
                throw TaskParserError.failed("parser.js failed to load: \(exception)")
            }
            guard context.objectForKeyedSubscript("memParse")?.isUndefined == false else {
                throw TaskParserError.failed("parser.js doesn't define memParse.")
            }
            self.context = Mutex(context)
        }

        /// Turns one line of text into a task draft, as of `now` in `timeZone`.
        public func parse(
            _ text: String,
            now: Date,
            timeZone: String,
            categories: [ParserCategory],
            skip: [MatchKind] = []
        ) throws -> TaskDraft {
            let input = Input(
                text: text,
                // The full style, not the field-by-field one, which leaves out the "Z". JavaScript reads
                // an ISO string with no offset as local time.
                now: now.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)),
                tz: timeZone,
                categories: categories,
                skip: skip
            )
            let json = String(decoding: try JSONEncoder().encode(input), as: UTF8.self)
            let result: String? = context.withLock { context in
                context.exception = nil
                let value = context.objectForKeyedSubscript("memParse")?.call(withArguments: [json])
                return context.exception == nil ? value?.toString() : nil
            }
            guard let result else {
                throw TaskParserError.failed("memParse threw.")
            }
            let output = try JSONDecoder().decode(Output.self, from: Data(result.utf8))
            if let draft = output.draft, output.ok {
                return draft
            }
            if output.rangeError == true {
                throw TaskParserError.unknownTimeZone(timeZone)
            }
            throw TaskParserError.failed(output.error ?? "unknown error")
        }
    }
#endif
