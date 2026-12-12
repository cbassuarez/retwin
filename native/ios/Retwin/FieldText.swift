import Foundation

// Use the app language chosen by iOS and its English fallback. Only authored
// messages are keys. Imported labels and notes are always arguments.
func fieldText(_ key: StaticString) -> String {
    NSLocalizedString(String(describing: key), comment: "")
}

func fieldFormat(_ key: StaticString, _ arguments: CVarArg...) -> String {
    // Locale-aware printf groups dimensions (2015 mm can become 2.015 mm).
    // Format each number without grouping, leaving names and notes untouched.
    let format = fieldText(key)
    let decimal = Locale.current.decimalSeparator ?? "."
    guard decimal != ".", arguments.contains(where: { $0 is Float || $0 is Double }) else {
        return String(format: format, arguments: arguments)
    }
    var values = arguments.makeIterator()
    return format.replacing(#/%(?:@|ld|\+?\.\d+f)/#) { specifier in
        let token = String(specifier.output)
        guard let argument = values.next() else { return token }
        let value = String(format: token, arguments: [argument])
        return token.hasSuffix("f") ? value.replacingOccurrences(of: ".", with: decimal) : value
    }
}

// Keep enough precision to distinguish a miss from the limit, even if the
// values differ by less than a display unit. Stored values stay numeric.
func fieldDecimal(_ value: Double) -> String {
    String(value).replacingOccurrences(of: ".", with: Locale.current.decimalSeparator ?? ".")
}
