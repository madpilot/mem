import Foundation
import Testing

@testable import MemKit

/// The shared fixture file, read straight from the parser package so both hosts run one corpus.
struct ParserFixtures: Decodable {
    struct Input: Decodable {
        var text: String?
        var now: String?
        var tz: String?
        var categories: [ParserCategory]?
        var skip: [MatchKind]?
    }

    struct Expected: Decodable {
        var title: String
        var categoryId: String?
        var priority: Int
        var doDate: TaskDate?
        var deadline: TaskDate?
    }

    struct Case: Decodable, CustomTestStringConvertible {
        var name: String
        var input: Input
        var expected: Expected

        var testDescription: String { name }
    }

    var defaults: Input
    var cases: [Case]

    static func load() throws -> ParserFixtures {
        let url = URL(filePath: #filePath)
            .deletingLastPathComponent()
            .appending(path: "../../../../packages/parser/fixtures/parser.json")
            .standardized
        return try JSONDecoder().decode(ParserFixtures.self, from: Data(contentsOf: url))
    }
}

@Suite("TaskParser")
struct TaskParserTests {
    static let fixtures = (try? ParserFixtures.load())?.cases ?? []

    @Test("finds the shared fixtures")
    func fixturesLoad() throws {
        #expect(try ParserFixtures.load().cases.count > 0)
    }

    @Test("produces the shared fixture drafts", arguments: fixtures)
    func fixture(_ fixture: ParserFixtures.Case) throws {
        let defaults = try ParserFixtures.load().defaults
        let now = try Date(
            fixture.input.now ?? defaults.now ?? "",
            strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        )

        let draft = try TaskParser().parse(
            fixture.input.text ?? "",
            now: now,
            timeZone: fixture.input.tz ?? defaults.tz ?? "",
            categories: fixture.input.categories ?? defaults.categories ?? [],
            skip: fixture.input.skip ?? []
        )

        #expect(draft.title == fixture.expected.title)
        #expect(draft.categoryId == fixture.expected.categoryId)
        #expect(draft.priority == fixture.expected.priority)
        #expect(draft.doDate == fixture.expected.doDate)
        #expect(draft.deadline == fixture.expected.deadline)
    }

    @Test("reports an unknown time zone")
    func unknownZone() throws {
        #expect(throws: TaskParserError.unknownTimeZone("Mars/Olympus")) {
            try TaskParser().parse(
                "Buy milk", now: Date(), timeZone: "Mars/Olympus", categories: [])
        }
    }
}

@Suite("Parser match ranges")
struct ParserMatchRangeTests {
    @Test("locates each token in the text it came from")
    func tokens() throws {
        let text = "Water 🌱 tomorrow #garden !!1"
        let draft = try TaskParser().parse(
            text, now: Date(timeIntervalSince1970: 1_798_671_600),
            timeZone: "Australia/Melbourne",
            categories: [ParserCategory(id: "garden", name: "Garden")])

        let found = draft.matches.compactMap { match in
            match.range(in: text).map { String(text[$0]) }
        }

        #expect(Set(found) == ["tomorrow", "#garden", "!!1"])
    }

    @Test("gives no range when the offsets run past the text")
    func stale() {
        let match = ParserMatch(kind: .priority, start: 4, end: 7, text: "!!1")

        #expect(match.range(in: "Hi") == nil)
    }
}
