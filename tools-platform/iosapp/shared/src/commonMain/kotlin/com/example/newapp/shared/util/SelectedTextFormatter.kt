package com.example.newapp.shared.util

/** One on-screen text of a message, in reading order, and what separates it from the next one when copied. */
data class SelectableTextSegment(val text: String, val separator: String = "\n")

/**
 * Compose joins the texts of a multi-block selection without any separator, so paragraphs, list markers and
 * table cells run together. Puts the separators back and drops the thin padding spaces drawn around inline code.
 */
object SelectedTextFormatter {
    private const val CHIP_PADDING = "\u202F"

    fun format(selected: String, segments: List<SelectableTextSegment>): String {
        if (selected.isEmpty()) return selected
        if (segments.any { it.text.contains(selected) }) return clean(selected)
        val start = segments.joinToString("") { it.text }.indexOf(selected)
        if (start < 0) return clean(selected)
        val end = start + selected.length
        val out = StringBuilder()
        var offset = 0
        for (segment in segments) {
            val segmentEnd = offset + segment.text.length
            val from = maxOf(start, offset)
            val to = minOf(end, segmentEnd)
            if (from < to) {
                out.append(segment.text, from - offset, to - offset)
                if (end > segmentEnd) out.append(segment.separator)
            }
            offset = segmentEnd
        }
        return clean(out.toString())
    }

    private fun clean(text: String): String = text.replace(CHIP_PADDING, "")
}
