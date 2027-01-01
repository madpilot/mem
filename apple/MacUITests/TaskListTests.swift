import XCTest

/// Drives the Mac app on its demo data, for what only real clicks, drags and keys show: whether
/// a row's drag starts, whether the window takes the next click after one, and whether the
/// list's keys reach it.
@MainActor
final class TaskListTests: XCTestCase {
    // Lazy, so it's made on the main actor in a test, not in the test case's nonisolated init.
    private lazy var app = XCUIApplication()

    // MARK: Dragging

    func testDroppingATaskOnACategoryMovesIt() {
        launch()
        go(to: "Inbox")

        task("Pick up the dry cleaning").click(forDuration: 0.5, thenDragTo: sidebar("Home"))

        XCTAssertTrue(task("Pick up the dry cleaning").waitForNonExistence(timeout: 3))
        go(to: "Home")
        XCTAssertTrue(task("Pick up the dry cleaning").waitForExistence(timeout: 3))
    }

    func testTheFirstClickAfterADragLands() {
        launch()
        go(to: "Inbox")
        task("Pick up the dry cleaning").click(forDuration: 0.5, thenDragTo: sidebar("Home"))
        XCTAssertTrue(task("Pick up the dry cleaning").waitForNonExistence(timeout: 3))

        sidebar("Today").click()

        // Only Today lists it: it's in Work, with no Inbox or Home copy.
        XCTAssertTrue(task("Review pull requests").waitForExistence(timeout: 3))
    }

    func testDraggingATaskAboveAnotherReordersIt() {
        launch()
        go(to: "Work")
        let first = task("Review pull requests")
        let second = task("Plan the team offsite")
        XCTAssertLessThan(first.frame.minY, second.frame.minY)

        // Onto the top half of the first row, so the gap is above it.
        second.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .click(
                forDuration: 0.5,
                thenDragTo: first.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)))

        let moved = expectation(
            for: NSPredicate { _, _ in second.frame.minY < first.frame.minY }, evaluatedWith: nil)
        wait(for: [moved], timeout: 3)
    }

    func testTheFirstClickAfterAReorderLands() {
        launch()
        go(to: "Work")
        let first = task("Review pull requests")
        let second = task("Plan the team offsite")
        second.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .click(
                forDuration: 0.5,
                thenDragTo: first.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)))

        sidebar("Inbox").click()

        XCTAssertTrue(task("Pick up the dry cleaning").waitForExistence(timeout: 3))
    }

    func testTheFirstClickAfterACancelledDragLands() {
        launch()
        go(to: "Inbox")
        let dragged = task("Pick up the dry cleaning")
        // Off to the right of the list's rows, where nothing takes a drop.
        dragged.click(
            forDuration: 0.5,
            thenDragTo: app.staticTexts["Inbox"].firstMatch)

        sidebar("Work").click()

        XCTAssertTrue(task("Review pull requests").waitForExistence(timeout: 3))
    }

    func testTheFirstClickAfterACategoryDragLands() {
        launch()
        go(to: "Inbox")
        // Home above Work, in the sidebar.
        sidebar("Home").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .click(
                forDuration: 0.5,
                thenDragTo: sidebar("Work").coordinate(
                    withNormalizedOffset: CGVector(dx: 0.5, dy: 0)))

        sidebar("Today").click()

        XCTAssertTrue(task("Review pull requests").waitForExistence(timeout: 3))
    }

    // MARK: Clicking

    func testAClickOpensTheTask() {
        launch()
        go(to: "Inbox")

        task("Call Sam back").click()

        XCTAssertTrue(openTask("Call Sam back").waitForExistence(timeout: 3))
    }

    func testCommandClickPicksAnotherTask() {
        launch()
        go(to: "Inbox")
        task("Pick up the dry cleaning").click()

        XCUIElement.perform(withKeyModifiers: .command) {
            task("Call Sam back").click()
        }

        XCTAssertTrue(app.staticTexts["2 selected"].waitForExistence(timeout: 3))
    }

    func testShiftClickPicksTheRangeFromTheFirst() {
        launch()
        go(to: "Inbox")
        task("Pick up the dry cleaning").click()

        XCUIElement.perform(withKeyModifiers: .shift) {
            task("Call Sam back").click()
        }

        XCTAssertTrue(app.staticTexts["2 selected"].waitForExistence(timeout: 3))
    }

    func testAfterSelectTaskAClickAddsOrRemovesATask() {
        launch()
        go(to: "Inbox")
        task("Pick up the dry cleaning").rightClick()
        app.menuItems["Select Task"].click()
        XCTAssertTrue(app.staticTexts["1 selected"].waitForExistence(timeout: 3))

        task("Call Sam back").click()
        XCTAssertTrue(app.staticTexts["2 selected"].waitForExistence(timeout: 3))
        task("Call Sam back").click()
        XCTAssertTrue(app.staticTexts["1 selected"].waitForExistence(timeout: 3))
    }

    // MARK: Keys

    func testTheArrowKeysMoveThroughTheList() {
        launch()
        go(to: "Inbox")

        app.typeKey(.downArrow, modifierFlags: [])
        XCTAssertTrue(openTask("Pick up the dry cleaning").waitForExistence(timeout: 3))
        app.typeKey(.downArrow, modifierFlags: [])
        XCTAssertTrue(openTask("Call Sam back").waitForExistence(timeout: 3))
    }

    func testJAndKMoveThroughTheList() {
        launch()
        go(to: "Inbox")

        app.typeKey("j", modifierFlags: [])
        app.typeKey("j", modifierFlags: [])
        XCTAssertTrue(openTask("Call Sam back").waitForExistence(timeout: 3))
        app.typeKey("k", modifierFlags: [])
        XCTAssertTrue(openTask("Pick up the dry cleaning").waitForExistence(timeout: 3))
    }

    func testTheKeysStillWorkAfterADrag() {
        launch()
        go(to: "Inbox")
        task("Pick up the dry cleaning").click(forDuration: 0.5, thenDragTo: sidebar("Home"))
        XCTAssertTrue(task("Pick up the dry cleaning").waitForNonExistence(timeout: 3))

        app.typeKey(.downArrow, modifierFlags: [])

        XCTAssertTrue(openTask("Call Sam back").waitForExistence(timeout: 3))
    }

    func testEscapeClosesTheTask() {
        launch()
        go(to: "Inbox")
        task("Call Sam back").click()
        XCTAssertTrue(openTask("Call Sam back").waitForExistence(timeout: 3))

        app.typeKey(.escape, modifierFlags: [])

        XCTAssertTrue(openTask("Call Sam back").waitForNonExistence(timeout: 3))
    }

    func testDeleteAsksFirst() {
        launch()
        go(to: "Inbox")
        task("Call Sam back").click()
        XCTAssertTrue(openTask("Call Sam back").waitForExistence(timeout: 3))

        app.typeKey(.delete, modifierFlags: [])

        XCTAssertTrue(app.staticTexts["Delete 1 task?"].waitForExistence(timeout: 3))
    }

    func testGThenIGoesToTheInbox() {
        launch()
        // The app opens on the page it last showed. A click on the sidebar's row for that page
        // leaves the sidebar the keys, as the selection doesn't change, and its type-to-select
        // takes G as a jump to Garden. This was so before the Mac lists picked rows natively.
        XCTExpectFailure("#138: a click on the page already open leaves the sidebar the keys.")
        go(to: "Today")
        XCTAssertTrue(task("Review pull requests").waitForExistence(timeout: 3))

        app.typeKey("g", modifierFlags: [])
        app.typeKey("i", modifierFlags: [])

        // Only the Inbox lists it: it has no date.
        XCTAssertTrue(task("Pick up the dry cleaning").waitForExistence(timeout: 3))
    }

    func testATypesIntoANewTaskAtTheEndOfTheList() {
        launch()
        go(to: "Inbox")

        app.typeKey("a", modifierFlags: [])
        app.typeText("Buy bread\r")

        XCTAssertTrue(task("Buy bread").waitForExistence(timeout: 3))
    }

    // MARK: Helpers

    /// setUp can't launch it: it runs off the main actor, where XCUIApplication can't be used.
    private func launch() {
        continueAfterFailure = false
        app.launchArguments = ["-demo"]
        app.launch()
    }

    private func go(to item: String) {
        sidebar(item).click()
    }

    private func sidebar(_ item: String) -> XCUIElement {
        app.outlines.firstMatch.staticTexts[item]
    }

    /// A row's title. A long one can be cut short with an ellipsis, so its start is enough.
    private func task(_ title: String) -> XCUIElement {
        app.staticTexts
            .matching(
                NSPredicate(
                    format: "value == %@ OR value BEGINSWITH %@", title, String(title.prefix(15)))
            )
            .firstMatch
    }

    /// The inspector's title field, showing the task that's open.
    private func openTask(_ title: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(
                NSPredicate(format: "placeholderValue == %@ AND value == %@", "Task name", title)
            )
            .firstMatch
    }
}
