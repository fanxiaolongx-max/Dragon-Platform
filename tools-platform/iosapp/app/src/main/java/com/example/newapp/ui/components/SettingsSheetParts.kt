package com.example.newapp.ui.components

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.example.newapp.shared.util.QrCode
import com.example.newapp.ui.theme.LocalDragonClawPalette
import kotlin.math.floor

/** Building blocks shared by the settings sheets, so they all look and behave the same. */

internal fun settingsText(lang: String, zh: String, en: String): String = if (lang == "en") en else zh

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SettingsSheet(
    title: String,
    lang: String,
    onDismiss: () -> Unit,
    onRefresh: (() -> Unit)? = null,
    header: @Composable ColumnScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit
) {
    val palette = LocalDragonClawPalette.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = palette.elevatedSurface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.9f)
                .navigationBarsPadding()
                .padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = palette.inkPrimary, modifier = Modifier.weight(1f))
                if (onRefresh != null) {
                    IconButton(onClick = onRefresh) {
                        Icon(Icons.Rounded.Refresh, contentDescription = settingsText(lang, "刷新", "Refresh"), tint = palette.accentStrong)
                    }
                }
                TextButton(onClick = onDismiss) {
                    Text(settingsText(lang, "完成", "Done"), color = palette.accentStrong)
                }
            }
            header()
            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                // Line height follows the text size, so small print that wraps stays together.
                CompositionLocalProvider(LocalTextStyle provides LocalTextStyle.current.copy(lineHeight = 1.4.em)) { content() }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
internal fun SettingsCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val palette = LocalDragonClawPalette.current
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = palette.cardSurface,
        border = BorderStroke(0.5.dp, palette.hairLine),
        modifier = modifier.fillMaxWidth()
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(14.dp), content = content)
    }
}

@Composable
internal fun SettingsHeading(text: String) {
    Text(text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = LocalDragonClawPalette.current.inkMuted)
}

@Composable
internal fun SettingsHint(text: String, modifier: Modifier = Modifier) {
    Text(text, fontSize = 12.sp, lineHeight = 17.sp, color = LocalDragonClawPalette.current.inkMuted, modifier = modifier)
}

@Composable
internal fun SettingsNotice(text: String?, isError: Boolean = false) {
    if (text.isNullOrBlank()) return
    val palette = LocalDragonClawPalette.current
    val ink = if (isError) palette.danger else palette.accentStrong
    Surface(shape = RoundedCornerShape(12.dp), color = ink.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth()) {
        Text(text, color = ink, fontSize = 12.sp, lineHeight = 17.sp, modifier = Modifier.padding(10.dp))
    }
}

@Composable
internal fun SettingsLoading() {
    Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = LocalDragonClawPalette.current.accentStrong)
    }
}

@Composable
internal fun SettingsTabs(labels: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    val palette = LocalDragonClawPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(palette.chipSurface, CircleShape)
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        labels.forEachIndexed { index, label ->
            val active = index == selected
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .weight(1f)
                    .clip(CircleShape)
                    .background(if (active) palette.accentStrong else Color.Transparent)
                    .clickable { onSelect(index) }
                    .padding(vertical = 9.dp)
            ) {
                Text(
                    label,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    color = if (active) Color.White else palette.inkSecondary
                )
            }
        }
    }
}

@Composable
internal fun SettingsPill(text: String, color: Color) {
    Surface(shape = CircleShape, color = color.copy(alpha = 0.14f)) {
        Text(text, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, color = color, modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp))
    }
}

/** Small button used inside cards. */
@Composable
internal fun SettingsAction(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    busy: Boolean = false,
    danger: Boolean = false,
    primary: Boolean = false
) {
    val palette = LocalDragonClawPalette.current
    val ink = when {
        primary -> Color.White
        danger -> palette.danger
        else -> palette.accentStrong
    }
    val fill = when {
        primary -> palette.accentStrong
        danger -> palette.danger.copy(alpha = 0.1f)
        else -> palette.accent.copy(alpha = 0.12f)
    }
    val usable = enabled && !busy
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .heightIn(min = 36.dp)
            .clip(CircleShape)
            .background(if (usable || busy) fill else palette.chipSurface)
            .clickable(enabled = usable, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 7.dp)
    ) {
        if (busy) {
            CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = ink)
            Spacer(Modifier.width(6.dp))
        } else if (icon != null) {
            Icon(icon, contentDescription = null, tint = if (usable) ink else palette.inkMuted, modifier = Modifier.size(15.dp))
            Spacer(Modifier.width(5.dp))
        }
        Text(text, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, textAlign = TextAlign.Center, color = if (usable || busy) ink else palette.inkMuted)
    }
}

/** Buttons or chips side by side; the ones that do not fit go to the next line. Chips bring their own space above and below. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SettingsFlow(rowGap: Dp = 8.dp, content: @Composable () -> Unit) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(rowGap),
        modifier = Modifier.fillMaxWidth()
    ) { content() }
}

@Composable
internal fun SettingsToggle(
    title: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit,
    enabled: Boolean = true,
    hint: String? = null
) {
    val palette = LocalDragonClawPalette.current
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.weight(1f).padding(end = 10.dp)) {
            Text(title, fontSize = 13.5.sp, color = palette.inkPrimary)
            if (!hint.isNullOrBlank()) Text(hint, fontSize = 11.sp, lineHeight = 15.sp, color = palette.inkMuted)
        }
        SettingsSwitch(title, checked, enabled, onChange)
    }
}

@Composable
internal fun SettingsSwitch(label: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    val palette = LocalDragonClawPalette.current
    Switch(
        checked = checked,
        onCheckedChange = onChange,
        enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedTrackColor = palette.accentStrong,
            checkedThumbColor = Color.White,
            uncheckedTrackColor = palette.chipSurface,
            uncheckedThumbColor = palette.inkMuted,
            uncheckedBorderColor = palette.inkMuted.copy(alpha = 0.5f)
        ),
        modifier = Modifier.semantics { contentDescription = label }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SettingsChip(label: String, selected: Boolean, enabled: Boolean = true, onClick: () -> Unit) {
    val palette = LocalDragonClawPalette.current
    FilterChip(
        selected = selected,
        enabled = enabled,
        onClick = onClick,
        label = { Text(label, fontSize = 11.5.sp) },
        colors = FilterChipDefaults.filterChipColors(
            labelColor = palette.inkSecondary,
            selectedContainerColor = palette.accentStrong,
            selectedLabelColor = Color.White
        )
    )
}

/** A dialog button that looks switched off while it cannot be used. */
@Composable
internal fun SettingsDialogButton(text: String, enabled: Boolean = true, quiet: Boolean = false, onClick: () -> Unit) {
    val palette = LocalDragonClawPalette.current
    TextButton(
        enabled = enabled,
        onClick = onClick,
        colors = ButtonDefaults.textButtonColors(
            contentColor = if (quiet) palette.inkMuted else palette.accentStrong,
            disabledContentColor = palette.inkMuted.copy(alpha = 0.5f)
        )
    ) { Text(text) }
}

@Composable
internal fun SettingsSearch(value: String, onChange: (String) -> Unit, placeholder: String) {
    val palette = LocalDragonClawPalette.current
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        placeholder = { Text(placeholder, fontSize = 13.sp, color = palette.inkMuted) },
        leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(18.dp)) },
        trailingIcon = {
            if (value.isNotEmpty()) {
                IconButton(onClick = { onChange("") }) { Icon(Icons.Rounded.Close, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(17.dp)) }
            }
        },
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth()
    )
}

@Composable
internal fun SettingsField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    placeholder: String = "",
    secret: Boolean = false,
    singleLine: Boolean = true
) {
    val palette = LocalDragonClawPalette.current
    var shown by remember { mutableStateOf(false) }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label, fontSize = 12.sp) },
        placeholder = { if (placeholder.isNotEmpty()) Text(placeholder, fontSize = 13.sp, color = palette.inkMuted) },
        singleLine = singleLine,
        maxLines = if (singleLine) 1 else 5,
        visualTransformation = if (secret && !shown) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = if (secret) KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrect = false) else KeyboardOptions.Default,
        trailingIcon = if (!secret) null else ({
            IconButton(onClick = { shown = !shown }) {
                Icon(if (shown) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(18.dp))
            }
        }),
        modifier = Modifier.fillMaxWidth()
    )
}

@Composable
internal fun SettingsConfirm(
    title: String,
    text: String,
    confirm: String,
    lang: String,
    danger: Boolean = true,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.cardSurface,
        title = { Text(title, color = palette.inkPrimary, fontSize = 17.sp) },
        text = { Text(text, color = palette.inkSecondary, fontSize = 13.5.sp, lineHeight = 20.sp) },
        confirmButton = {
            TextButton(onClick = { onDismiss(); onConfirm() }) { Text(confirm, color = if (danger) palette.danger else palette.accentStrong) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(settingsText(lang, "取消", "Cancel"), color = palette.inkMuted) }
        }
    )
}

/** Black on white in both themes, with the four-module margin scanners expect. */
@Composable
internal fun QrCodeImage(text: String, description: String, modifier: Modifier = Modifier) {
    val code = remember(text) { QrCode.encodeOrNull(text) } ?: return
    Canvas(
        modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color.White)
            .semantics { contentDescription = description }
    ) {
        val cells = code.size + 8
        val cell = floor(size.minDimension / cells)
        if (cell < 1f) return@Canvas
        val left = floor((size.width - cell * code.size) / 2)
        val top = floor((size.height - cell * code.size) / 2)
        for (y in 0 until code.size) for (x in 0 until code.size) {
            if (code.isDark(x, y)) drawRect(Color.Black, Offset(left + x * cell, top + y * cell), Size(cell, cell))
        }
    }
}

/** Copies without showing the text in the clipboard preview of Android 13 and later. */
internal fun copySensitive(context: Context, text: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    val clip = ClipData.newPlainText("", text)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    }
    clipboard.setPrimaryClip(clip)
}
