package cn.studev.app

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult

/** The paragraph may span the available line. Measure each line of ink against the actual text node. */
internal fun SemanticsNodeInteraction.assertFullLabel(text: String) {
    val layouts = mutableListOf<TextLayoutResult>()
    assertIsDisplayed().performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
    val result = layouts.single()
    check(!result.didOverflowHeight && result.getLineEnd(result.lineCount - 1) == text.length &&
        (0 until result.lineCount).all { line ->
            !result.isLineEllipsized(line) && result.getLineRight(line) <= result.size.width + 1 &&
                result.getLineLeft(line) >= -1
        }) { "Clipped label: $text" }
}
