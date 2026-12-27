package com.example.newapp.shared.util

/** A finished QR code: [size] modules per side, without the quiet zone. */
class QrMatrix(val size: Int, private val modules: Array<BooleanArray>) {
    fun isDark(x: Int, y: Int): Boolean =
        x in 0 until size && y in 0 until size && modules[y][x]
}

/**
 * QR encoder: byte mode, error correction M, version 1-40 picked by length.
 * Port of the web app's js/shared/qr-code.js; both must give the same modules for the same text.
 */
object QrCode {
    private val ECC_PER_BLOCK_M = intArrayOf(-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28)
    private val BLOCKS_M = intArrayOf(-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49)

    /** Null when the text is empty or too long for one code. */
    fun encodeOrNull(text: String): QrMatrix? = if (text.isEmpty()) null else runCatching { encode(text) }.getOrNull()

    fun encode(text: String): QrMatrix {
        val bytes = text.encodeToByteArray().map { it.toInt() and 0xFF }
        val (version, codewords) = encodeData(bytes)
        val size = version * 4 + 17
        val modules = Array(size) { BooleanArray(size) }
        val isFunction = Array(size) { BooleanArray(size) }
        fun setFunction(x: Int, y: Int, dark: Boolean) { modules[y][x] = dark; isFunction[y][x] = true }

        for (i in 0 until size) {
            setFunction(6, i, i % 2 == 0)
            setFunction(i, 6, i % 2 == 0)
        }
        for ((cx, cy) in listOf(3 to 3, size - 4 to 3, 3 to size - 4)) {
            for (dy in -4..4) for (dx in -4..4) {
                val dist = maxOf(kotlin.math.abs(dx), kotlin.math.abs(dy))
                val x = cx + dx
                val y = cy + dy
                if (x in 0 until size && y in 0 until size) setFunction(x, y, dist != 2 && dist != 4)
            }
        }
        val align = alignmentPositions(version, size)
        val last = align.size - 1
        for (i in align.indices) for (j in align.indices) {
            if ((i == 0 && j == 0) || (i == 0 && j == last) || (i == last && j == 0)) continue
            for (dy in -2..2) for (dx in -2..2) {
                setFunction(align[j] + dx, align[i] + dy, maxOf(kotlin.math.abs(dx), kotlin.math.abs(dy)) != 1)
            }
        }
        fun drawFormat(mask: Int) {
            var rem = mask // level M has format bits 0
            repeat(10) { rem = (rem shl 1) xor ((rem ushr 9) * 0x537) }
            val bits = ((mask shl 10) or rem) xor 0x5412
            fun bit(i: Int) = (bits ushr i) and 1 != 0
            for (i in 0..5) setFunction(8, i, bit(i))
            setFunction(8, 7, bit(6))
            setFunction(8, 8, bit(7))
            setFunction(7, 8, bit(8))
            for (i in 9 until 15) setFunction(14 - i, 8, bit(i))
            for (i in 0 until 8) setFunction(size - 1 - i, 8, bit(i))
            for (i in 8 until 15) setFunction(8, size - 15 + i, bit(i))
            setFunction(8, size - 8, true)
        }
        drawFormat(0)
        if (version >= 7) {
            var rem = version
            repeat(12) { rem = (rem shl 1) xor ((rem ushr 11) * 0x1F25) }
            val bits = (version shl 12) or rem
            for (i in 0 until 18) {
                val dark = (bits ushr i) and 1 != 0
                val a = size - 11 + i % 3
                val b = i / 3
                setFunction(a, b, dark)
                setFunction(b, a, dark)
            }
        }

        val data = addEccAndInterleave(version, codewords)
        var bitIndex = 0
        var right = size - 1
        while (right >= 1) {
            if (right == 6) right = 5
            for (vert in 0 until size) for (j in 0 until 2) {
                val x = right - j
                val upward = ((right + 1) and 2) == 0
                val y = if (upward) size - 1 - vert else vert
                if (!isFunction[y][x] && bitIndex < data.size * 8) {
                    modules[y][x] = (data[bitIndex ushr 3] ushr (7 - (bitIndex and 7))) and 1 != 0
                    bitIndex += 1
                }
            }
            right -= 2
        }

        fun applyMask(mask: Int) {
            for (y in 0 until size) for (x in 0 until size) {
                if (!isFunction[y][x] && maskHit(mask, x, y)) modules[y][x] = !modules[y][x]
            }
        }
        var bestMask = 0
        var bestScore = Int.MAX_VALUE
        for (mask in 0 until 8) {
            applyMask(mask)
            drawFormat(mask)
            val score = penalty(size, modules)
            if (score < bestScore) { bestScore = score; bestMask = mask }
            applyMask(mask)
        }
        applyMask(bestMask)
        drawFormat(bestMask)
        return QrMatrix(size, modules)
    }

    private fun rawDataModules(version: Int): Int {
        var result = (16 * version + 128) * version + 64
        if (version >= 2) {
            val numAlign = version / 7 + 2
            result -= (25 * numAlign - 10) * numAlign - 55
            if (version >= 7) result -= 36
        }
        return result
    }

    private fun dataCodewords(version: Int): Int =
        rawDataModules(version) / 8 - ECC_PER_BLOCK_M[version] * BLOCKS_M[version]

    private fun gfMul(x: Int, y: Int): Int {
        var z = 0
        for (i in 7 downTo 0) {
            z = (z shl 1) xor ((z ushr 7) * 0x11D)
            z = z xor (((y ushr i) and 1) * x)
        }
        return z and 0xFF
    }

    private fun rsDivisor(degree: Int): IntArray {
        val result = IntArray(degree)
        result[degree - 1] = 1
        var root = 1
        repeat(degree) {
            for (j in result.indices) {
                result[j] = gfMul(result[j], root)
                if (j + 1 < result.size) result[j] = result[j] xor result[j + 1]
            }
            root = gfMul(root, 0x02)
        }
        return result
    }

    private fun rsRemainder(data: List<Int>, divisor: IntArray): List<Int> {
        val result = ArrayDeque(List(divisor.size) { 0 })
        for (byte in data) {
            val factor = byte xor result.removeFirst()
            result.addLast(0)
            for (i in divisor.indices) result[i] = result[i] xor gfMul(divisor[i], factor)
        }
        return result
    }

    private fun encodeData(bytes: List<Int>): Pair<Int, List<Int>> {
        fun lengthBits(version: Int) = if (version <= 9) 8 else 16
        val version = (1..40).firstOrNull { 4 + lengthBits(it) + bytes.size * 8 <= dataCodewords(it) * 8 }
            ?: throw IllegalArgumentException("Text is too long for a QR code")
        val bits = ArrayList<Int>()
        fun append(value: Int, length: Int) { for (i in length - 1 downTo 0) bits.add((value ushr i) and 1) }
        append(0x4, 4)
        append(bytes.size, lengthBits(version))
        bytes.forEach { append(it, 8) }
        val capacity = dataCodewords(version) * 8
        append(0, minOf(4, capacity - bits.size))
        append(0, (8 - bits.size % 8) % 8)
        var pad = 0xEC
        while (bits.size < capacity) {
            append(pad, 8)
            pad = pad xor (0xEC xor 0x11)
        }
        return version to bits.chunked(8).map { chunk -> chunk.fold(0) { acc, bit -> (acc shl 1) or bit } }
    }

    private fun addEccAndInterleave(version: Int, data: List<Int>): List<Int> {
        val numBlocks = BLOCKS_M[version]
        val eccLength = ECC_PER_BLOCK_M[version]
        val rawCodewords = rawDataModules(version) / 8
        val numShortBlocks = numBlocks - rawCodewords % numBlocks
        val shortBlockLength = rawCodewords / numBlocks
        val divisor = rsDivisor(eccLength)
        var offset = 0
        val blocks = List(numBlocks) { i ->
            val length = shortBlockLength - eccLength + if (i < numShortBlocks) 0 else 1
            val block = data.subList(offset, offset + length)
            offset += length
            block + (if (i < numShortBlocks) listOf(0) else emptyList()) + rsRemainder(block, divisor)
        }
        val result = ArrayList<Int>(rawCodewords)
        for (i in blocks[0].indices) blocks.forEachIndexed { j, block ->
            if (i != shortBlockLength - eccLength || j >= numShortBlocks) result.add(block[i])
        }
        return result
    }

    private fun alignmentPositions(version: Int, size: Int): List<Int> {
        if (version == 1) return emptyList()
        val numAlign = version / 7 + 2
        val step = if (version == 32) 26 else (version * 4 + 4 + numAlign * 2 - 3) / (numAlign * 2 - 2) * 2
        val tail = ArrayList<Int>()
        var pos = size - 7
        while (tail.size < numAlign - 1) { tail.add(0, pos); pos -= step }
        return listOf(6) + tail
    }

    private fun maskHit(mask: Int, x: Int, y: Int): Boolean = when (mask) {
        0 -> (x + y) % 2 == 0
        1 -> y % 2 == 0
        2 -> x % 3 == 0
        3 -> (x + y) % 3 == 0
        4 -> (x / 3 + y / 2) % 2 == 0
        5 -> x * y % 2 + x * y % 3 == 0
        6 -> (x * y % 2 + x * y % 3) % 2 == 0
        else -> ((x + y) % 2 + x * y % 3) % 2 == 0
    }

    private fun penalty(size: Int, modules: Array<BooleanArray>): Int {
        var score = 0
        fun lines(get: (Int, Int) -> Boolean) {
            for (a in 0 until size) {
                var run = 1
                for (b in 1..size) {
                    if (b < size && get(a, b) == get(a, b - 1)) run += 1
                    else {
                        if (run >= 5) score += 3 + (run - 5)
                        run = 1
                    }
                }
                // Finder-like pattern, with four light modules assumed on both sides of the line.
                fun padded(i: Int): Boolean = (i - 4) in 0 until size && get(a, i - 4)
                for (b in 0..size + 8 - 11) {
                    var bits = 0
                    for (k in 0 until 11) bits = (bits shl 1) or (if (padded(b + k)) 1 else 0)
                    if (bits == 0b10111010000 || bits == 0b00001011101) score += 40
                }
            }
        }
        lines { a, b -> modules[a][b] }
        lines { a, b -> modules[b][a] }
        for (y in 0 until size - 1) for (x in 0 until size - 1) {
            val c = modules[y][x]
            if (c == modules[y][x + 1] && c == modules[y + 1][x] && c == modules[y + 1][x + 1]) score += 3
        }
        val dark = modules.sumOf { row -> row.count { it } }
        val total = size * size
        val distance = kotlin.math.abs(dark * 20 - total * 10)
        score += ((distance + total - 1) / total - 1) * 10
        return score
    }
}
