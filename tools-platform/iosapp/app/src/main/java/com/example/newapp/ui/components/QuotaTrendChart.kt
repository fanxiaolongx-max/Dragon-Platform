package com.example.newapp.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.newapp.shared.model.QuotaHistoryResponse
import com.example.newapp.shared.model.QuotaHistorySeries
import com.example.newapp.shared.util.QuotaTrend
import com.example.newapp.shared.util.QuotaTrendPoint
import com.example.newapp.state.DragonClawViewModel
import com.example.newapp.ui.theme.LocalDragonClawPalette
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

private fun trendTime(at: Long, pattern: String): String = SimpleDateFormat(pattern, Locale.getDefault()).format(Date(at))

/** Remaining quota of one desktop agent over time. One pool at a time, so the line needs no legend. */
@Composable
internal fun QuotaTrendSection(vm: DragonClawViewModel, provider: String) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    var days by remember { mutableIntStateOf(1) }
    var history by remember { mutableStateOf<QuotaHistoryResponse?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf("") }

    LaunchedEffect(provider, days) {
        error = null
        vm.sdk.fetchDesktopQuotaHistory(vm.token, provider, days, onSuccess = { history = it }, onError = { error = it })
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider(color = palette.hairLine)
        SettingsFlow(rowGap = 0.dp) {
            listOf(1 to settingsText(lang, "24 小时", "24 hours"), 7 to settingsText(lang, "7 天", "7 days"), 30 to settingsText(lang, "30 天", "30 days")).forEach { (value, label) ->
                SettingsChip(label, days == value) { days = value }
            }
        }
        val data = history
        val series = data?.series.orEmpty()
        val current = series.firstOrNull { it.key == selected } ?: series.firstOrNull()
        when {
            error != null -> SettingsNotice(error, isError = true)
            data == null -> SettingsLoading()
            current == null -> SettingsHint(settingsText(lang, "这段时间还没有记录。电脑上的 Dragon Claw 每次读取额度都会记一笔。", "Nothing recorded in this period yet. Dragon Claw saves a sample each time it reads the quota."))
            else -> {
                if (series.size > 1) {
                    SettingsFlow(rowGap = 0.dp) {
                        series.forEach { item ->
                            SettingsChip(QuotaTrend.label(provider, item, lang), item.key == current.key) { selected = item.key }
                        }
                    }
                }
                QuotaTrendChart(current, data.from, data.to, data.step, QuotaTrend.label(provider, current, lang), lang)
            }
        }
    }
}

@Composable
private fun QuotaTrendChart(series: QuotaHistorySeries, from: Long, to: Long, step: Long, name: String, lang: String) {
    val palette = LocalDragonClawPalette.current
    val segments = remember(series, from, to) { QuotaTrend.segments(series, from, to, step) }
    var touched by remember(series, from, to) { mutableStateOf<QuotaTrendPoint?>(null) }
    val latest = segments.lastOrNull()?.end
    val point = touched ?: latest
    val dayPattern = if (to - from > 86_400_000L) "MM-dd" else "HH:mm"
    val measurer = rememberTextMeasurer()
    val axisStyle = TextStyle(fontSize = 10.sp, color = palette.inkMuted)
    val readout = when {
        point == null -> settingsText(lang, "没有可画的记录", "Nothing to draw")
        // An old sample is not "now": the computer may have been off since.
        touched != null || System.currentTimeMillis() - point.at > 30 * 60_000L ->
            settingsText(lang, "${trendTime(point.at, "MM-dd HH:mm")} 剩 ${point.remaining.roundToInt()}%", "${trendTime(point.at, "MM-dd HH:mm")}: ${point.remaining.roundToInt()}% left")
        else -> settingsText(lang, "现在剩 ${point.remaining.roundToInt()}%", "${point.remaining.roundToInt()}% left now")
    }

    Text(readout, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(150.dp)
            .semantics { contentDescription = "$name. $readout" }
            .pointerInput(segments) {
                val gutter = 34.dp.toPx()
                fun pick(x: Float) {
                    touched = QuotaTrend.nearest(segments, ((x - gutter) / (size.width - gutter - 6.dp.toPx())).toDouble())
                }
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    pick(down.position.x)
                    while (true) {
                        val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                        // Dragging up or down keeps scrolling the sheet; sideways reads the chart.
                        if (!change.pressed || change.isConsumed) break
                        val moved = change.position - down.position
                        if (abs(moved.x) > abs(moved.y)) change.consume()
                        pick(change.position.x)
                    }
                    touched = null
                }
            }
    ) {
        val left = 34.dp.toPx()
        val right = size.width - 6.dp.toPx()
        val top = 8.dp.toPx()
        val bottom = size.height - 20.dp.toPx()
        fun at(x: Double, y: Double) = Offset(left + (right - left) * x.toFloat(), top + (bottom - top) * y.toFloat())

        for (level in listOf(100, 50, 0)) {
            val y = at(0.0, (100 - level) / 100.0).y
            drawLine(palette.hairLine, Offset(left, y), Offset(right, y), 1.dp.toPx())
            val label = measurer.measure("$level%", axisStyle)
            drawText(label, topLeft = Offset(left - 6.dp.toPx() - label.size.width, y - label.size.height / 2f))
        }
        listOf(from to 0f, (from + to) / 2 to 0.5f, to to 1f).forEach { (time, anchor) ->
            val label = measurer.measure(trendTime(time, dayPattern), axisStyle)
            drawText(label, topLeft = Offset(left + (right - left - label.size.width) * anchor, size.height - label.size.height))
        }

        for (segment in segments) {
            val start = at(segment.start.x, segment.start.y)
            if (segment.curves.isEmpty()) {
                drawCircle(palette.accentStrong, 2.5.dp.toPx(), start)
                continue
            }
            val line = Path().apply {
                moveTo(start.x, start.y)
                segment.curves.forEach { curve ->
                    val first = at(curve.c1x, curve.c1y)
                    val second = at(curve.c2x, curve.c2y)
                    val end = at(curve.end.x, curve.end.y)
                    cubicTo(first.x, first.y, second.x, second.y, end.x, end.y)
                }
            }
            val end = at(segment.end.x, segment.end.y)
            val area = Path().apply {
                addPath(line)
                lineTo(end.x, bottom)
                lineTo(start.x, bottom)
                close()
            }
            drawPath(area, palette.accentStrong.copy(alpha = 0.1f))
            drawPath(line, palette.accentStrong, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        point?.let {
            val center = at(it.x, it.y)
            if (touched != null) drawLine(palette.inkMuted.copy(alpha = 0.5f), Offset(center.x, top), Offset(center.x, bottom), 1.dp.toPx())
            drawCircle(palette.cardSurface, 6.dp.toPx(), center)
            drawCircle(palette.accentStrong, 4.dp.toPx(), center)
        }
    }
}
