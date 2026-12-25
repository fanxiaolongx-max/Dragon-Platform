package com.example.newapp.shared

import com.example.newapp.shared.util.SelectableTextSegment
import com.example.newapp.shared.util.SelectedTextFormatter
import kotlin.test.Test
import kotlin.test.assertEquals

class SelectedTextFormatterTest {
    private val segments = listOf(
        SelectableTextSegment("关于您的问题："),
        SelectableTextSegment("1.", " "),
        SelectableTextSegment("执行\u202Fthcli auth login\u202F完成登录"),
        SelectableTextSegment("名称", "\t"),
        SelectableTextSegment("用量")
    )

    @Test
    fun selectionInsideOneTextIsKept() {
        assertEquals("您的问题", SelectedTextFormatter.format("您的问题", segments))
        assertEquals("thcli auth", SelectedTextFormatter.format("\u202Fthcli auth", segments))
    }

    @Test
    fun selectionAcrossTextsGetsSeparatorsBack() {
        assertEquals(
            "问题：\n1. 执行thcli auth login完成登录\n名称\t用",
            SelectedTextFormatter.format("问题：1.执行\u202Fthcli auth login\u202F完成登录名称用", segments)
        )
    }

    @Test
    fun selectionEndingAtABoundaryHasNoTrailingSeparator() {
        assertEquals("问题：\n1.", SelectedTextFormatter.format("问题：1.", segments))
    }

    @Test
    fun unknownTextIsReturnedUnchanged() {
        assertEquals("别的内容", SelectedTextFormatter.format("别的内容", segments))
        assertEquals("", SelectedTextFormatter.format("", segments))
    }
}
