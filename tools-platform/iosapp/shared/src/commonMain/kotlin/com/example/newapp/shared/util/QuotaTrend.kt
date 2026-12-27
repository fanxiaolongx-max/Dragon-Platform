package com.example.newapp.shared.util

import com.example.newapp.shared.model.QuotaHistoryPoint
import com.example.newapp.shared.model.QuotaHistorySeries

/** One sample placed in the chart: x 0..1 from left to right, y 0..1 from 100 % down to 0 %. */
class QuotaTrendPoint(
    val x: Double,
    val y: Double,
    val at: Long,
    val remaining: Double,
    val resetsAt: String
)

/** Bezier step from the previous point to [end]. */
class TrendCurve(
    val c1x: Double,
    val c1y: Double,
    val c2x: Double,
    val c2y: Double,
    val end: QuotaTrendPoint
)

/** An unbroken stretch of the line: starts at [start] and follows [curves]. */
class TrendSegment(val start: QuotaTrendPoint, val curves: List<TrendCurve>) {
    val points: List<QuotaTrendPoint> get() = listOf(start) + curves.map { it.end }
    val end: QuotaTrendPoint get() = curves.lastOrNull()?.end ?: start
}

/**
 * Turns quota samples into line segments. Same rules as the web app's js/shared/quota-trend-chart.js:
 * the line breaks after a long gap, when the period resets and when the quota goes back up.
 */
object QuotaTrend {
    private const val HOUR = 3_600_000L

    fun maxGap(series: QuotaHistorySeries, step: Long): Long {
        val window = series.windowId.lowercase()
        val duration = series.durationMinutes ?: 0
        if ("week" in window || duration >= 1440) return 36 * HOUR
        if ("5h" in window || duration == 300) return 6 * HOUR
        for (point in series.points) {
            val untilReset = (parseIsoMillis(point.resetsAt) ?: continue) - point.at
            if (untilReset > 24 * HOUR) return 36 * HOUR
            if (untilReset in 1..6 * HOUR) return 6 * HOUR
        }
        return maxOf(6 * HOUR, if (step > 0) step * 12 else HOUR)
    }

    fun segments(series: QuotaHistorySeries, from: Long, to: Long, step: Long): List<TrendSegment> {
        if (to <= from) return emptyList()
        val gap = maxGap(series, step)
        val groups = ArrayList<MutableList<QuotaHistoryPoint>>()
        var last: QuotaHistoryPoint? = null
        for (point in series.points) {
            if (point.remaining.isNaN() || point.remaining < 0.0 || point.remaining > 100.0) continue
            val previous = last
            val resetMoved = previous != null && resetDistance(previous, point) > HOUR
            val rebound = previous != null && point.remaining > previous.remaining + 0.5
            val longGap = previous != null && (point.at - previous.at > gap || point.at <= previous.at)
            if (previous == null || resetMoved || rebound || longGap) groups.add(mutableListOf())
            groups.last().add(point)
            last = point
        }
        return groups.map { group -> smooth(group.map { place(it, from, to) }) }
    }

    /** The sample closest to the touched position, for the readout. */
    fun nearest(segments: List<TrendSegment>, x: Double): QuotaTrendPoint? =
        segments.flatMap { it.points }.minByOrNull { kotlin.math.abs(it.x - x) }

    fun latest(series: QuotaHistorySeries): QuotaHistoryPoint? = series.points.maxByOrNull { it.at }

    /** "5 小时", "本周"; Antigravity has several pools, so theirs also carry the pool name. */
    fun label(provider: String, series: QuotaHistorySeries, language: String): String {
        val english = language == "en"
        val week = if (english) "This week" else "本周"
        val period = when {
            series.windowId == "5h" -> if (english) "5 hours" else "5 小时"
            series.windowId == "weekly" -> week
            series.windowLabel.isNotBlank() -> "$week · ${series.windowLabel}"
            series.durationMinutes != null -> if (english) "${series.durationMinutes} min" else "${series.durationMinutes} 分钟"
            else -> series.windowId
        }
        if (provider != "antigravity") return period
        val pool = when (series.groupId) {
            "gemini" -> "Gemini"
            "third-party" -> "Claude / GPT"
            else -> series.groupLabel.ifBlank { series.groupId }
        }
        return "$pool · $period"
    }

    private fun resetDistance(a: QuotaHistoryPoint, b: QuotaHistoryPoint): Long {
        val first = parseIsoMillis(a.resetsAt) ?: return 0
        val second = parseIsoMillis(b.resetsAt) ?: return 0
        return kotlin.math.abs(second - first)
    }

    private fun place(point: QuotaHistoryPoint, from: Long, to: Long) = QuotaTrendPoint(
        x = ((point.at - from).toDouble() / (to - from).toDouble()).coerceIn(0.0, 1.0),
        y = (100.0 - point.remaining) / 100.0,
        at = point.at,
        remaining = point.remaining,
        resetsAt = point.resetsAt
    )

    private fun smooth(points: List<QuotaTrendPoint>): TrendSegment {
        val curves = (0 until points.size - 1).map { i ->
            val p1 = points[i]
            val p2 = points[i + 1]
            val p0 = points.getOrNull(i - 1) ?: p1
            val p3 = points.getOrNull(i + 2) ?: p2
            val minY = minOf(p1.y, p2.y)
            val maxY = maxOf(p1.y, p2.y)
            // Clamped so the curve never dips or rises where the samples do not.
            TrendCurve(
                c1x = (p1.x + (p2.x - p0.x) / 6).coerceIn(p1.x, p2.x),
                c1y = (p1.y + (p2.y - p0.y) / 6).coerceIn(minY, maxY),
                c2x = (p2.x - (p3.x - p1.x) / 6).coerceIn(p1.x, p2.x),
                c2y = (p2.y - (p3.y - p1.y) / 6).coerceIn(minY, maxY),
                end = p2
            )
        }
        return TrendSegment(points.first(), curves)
    }

    private val ISO = Regex("""^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$""")

    /** ISO 8601 to epoch milliseconds; times without an offset are UTC. Null when it is not a date. */
    fun parseIsoMillis(raw: String?): Long? {
        val match = ISO.matchEntire(raw?.trim().orEmpty()) ?: return null
        val (year, month, day, hour, minute, second, fraction, offset) = match.destructured
        val m = month.toInt()
        if (m !in 1..12) return null
        // Days since 1970-01-01 (Howard Hinnant's days_from_civil).
        val y = year.toLong() - if (m <= 2) 1 else 0
        val era = (if (y >= 0) y else y - 399) / 400
        val yearOfEra = y - era * 400
        val dayOfYear = (153 * (m + (if (m > 2) -3 else 9)) + 2) / 5 + day.toInt() - 1
        val dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
        val days = era * 146_097 + dayOfEra - 719_468
        val seconds = days * 86_400 + hour.toLong() * 3_600 + minute.toLong() * 60 + (second.toLongOrNull() ?: 0L)
        val offsetMinutes = offset.takeIf { it.length >= 5 }?.let {
            val digits = it.drop(1).replace(":", "")
            (digits.take(2).toLong() * 60 + digits.drop(2).toLong()) * if (it[0] == '-') -1 else 1
        } ?: 0L
        return seconds * 1_000 + (fraction.padEnd(3, '0').take(3).toLongOrNull() ?: 0L) - offsetMinutes * 60_000
    }
}
