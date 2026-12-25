// Run with: java -Djava.awt.headless=true tests/SwingFilterProbe.java
import java.awt.datatransfer.StringSelection;
import java.awt.event.ActionEvent;
import javax.swing.*;
import javax.swing.text.*;

public class SwingFilterProbe extends DocumentFilter {
    private static String operation;

    private static void trace(String method, int offset, int length, String text) {
        String arg = text == null ? "" : ", \"" + text.replace("\n", "\\n") + "\"";
        System.out.printf("%-24s %s(%d, %d%s)%n", operation, method, offset, length, arg);
    }

    @Override public void insertString(FilterBypass fb, int offset, String text, AttributeSet attrs)
            throws BadLocationException {
        System.out.printf("%-24s insertString(%d, \"%s\")%n", operation, offset, text);
        super.insertString(fb, offset, text, attrs);
    }

    @Override public void replace(FilterBypass fb, int offset, int length, String text, AttributeSet attrs)
            throws BadLocationException {
        trace("replace", offset, length, text);
        super.replace(fb, offset, length, text, attrs);
    }

    @Override public void remove(FilterBypass fb, int offset, int length) throws BadLocationException {
        trace("remove", offset, length, null);
        super.remove(fb, offset, length);
    }

    private static void run(JTextPane pane, String name, String command) {
        operation = name;
        Action action = pane.getActionMap().get(name);
        action.actionPerformed(new ActionEvent(pane, ActionEvent.ACTION_PERFORMED, command));
    }

    public static void main(String[] args) throws Exception {
        SwingUtilities.invokeAndWait(() -> {
            JTextPane pane = new JTextPane();
            AbstractDocument doc = (AbstractDocument) pane.getDocument();
            doc.setDocumentFilter(new SwingFilterProbe());
            run(pane, DefaultEditorKit.defaultKeyTypedAction, "a");
            run(pane, DefaultEditorKit.defaultKeyTypedAction, "b");
            pane.select(0, 2);
            run(pane, DefaultEditorKit.defaultKeyTypedAction, "x");
            run(pane, DefaultEditorKit.insertBreakAction, "\n");
            operation = "Plain text paste";
            pane.getTransferHandler().importData(pane, new StringSelection("cat"));
            run(pane, DefaultEditorKit.deletePrevCharAction, "");
            pane.setCaretPosition(0);
            run(pane, DefaultEditorKit.deleteNextCharAction, "");
            pane.select(0, 2);
            run(pane, DefaultEditorKit.deletePrevCharAction, "");
            operation = "Direct document call";
            try {
                doc.insertString(0, "A", null);
            } catch (BadLocationException ex) {
                throw new AssertionError(ex);
            }
        });
    }
}
