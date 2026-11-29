using System;
using System.Collections;
using System.Collections.Generic;
using System.Text.Json;

namespace Mebelero;

internal sealed class ShopJson {
    static readonly JsonSerializerOptions Options = new() { IncludeFields = true };
    internal string Serialize(object value) => JsonSerializer.Serialize(value, Options);

    internal Dictionary<string,object> ReadRow(string body) {
        try {
            using var document = JsonDocument.Parse(body);
            return ConvertValue(document.RootElement) as Dictionary<string,object>
                ?? throw new ArgumentException("Expected a JSON object");
        } catch (JsonException ex) { throw new ArgumentException("Invalid JSON", ex); }
    }

    static object ConvertValue(JsonElement element) {
        switch (element.ValueKind) {
            case JsonValueKind.Object:
                var row = new Dictionary<string,object>();
                foreach (var field in element.EnumerateObject()) row[field.Name] = ConvertValue(field.Value);
                return row;
            case JsonValueKind.Array:
                var items = new ArrayList();
                foreach (var item in element.EnumerateArray()) items.Add(ConvertValue(item));
                return items;
            case JsonValueKind.Number: return element.GetRawText();
            case JsonValueKind.String: return element.GetString();
            case JsonValueKind.True: return true;
            case JsonValueKind.False: return false;
            default: return null;
        }
    }
}
