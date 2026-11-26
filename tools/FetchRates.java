import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.math.MathContext;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

// Курсы валют Центрального банка Азербайджана (cbar.az) для iPhone-версии Azeri Currency Converter.
// Сайт ЦБ не разрешает браузеру читать свои данные (нет CORS), поэтому курсы забирает эта программа
// (на GitHub по расписанию, см. actions/update.yml) и кладёт рядом с приложением:
//   data/latest.json  - текущие курсы: {"date":"26.11.2026","rates":{"USD":1.7,...}}
//   data/history.csv  - курсы по понедельникам за последний год (для графиков)
// Логика как в Android-версии (MainActivity.kt): курс = Value / Nominal, металлы и SDR пропускаются,
// история догружается по порядку и останавливается на первой неудаче (без пропусков недель).
// Запуск:  java FetchRates.java <папка data>
public class FetchRates {

    // Валюты приложения (порядок как в Android-версии), манат - основа, его курс всегда 1
    static final List<String> CODES = List.of(
            "USD", "EUR", "AUD", "ARS", "BYN", "BGN", "BRL", "AED", "ZAR", "KRW", "CZK", "CLP", "CNY", "DKK",
            "GEL", "HKD", "INR", "GBP", "IDR", "IRR", "SEK", "CHF", "ILS", "CAD", "KWD", "KZT", "QAR", "KGS",
            "HUF", "LBP", "MYR", "MXN", "MDL", "EGP", "NOK", "UZS", "PKR", "PLN", "RON", "RUB", "RSD", "SGD",
            "SAR", "TRY", "TWD", "TJS", "TMT", "UAH", "JPY", "NZD");

    static final ZoneId BAKU = ZoneId.of("Asia/Baku");
    static final DateTimeFormatter URL_DATE = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    static final int MAX_FETCHES_PER_RUN = 60;

    static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(20)).build();

    record Bulletin(String date, Map<String, Double> rates) {}

    public static void main(String[] args) throws Exception {
        Path dir = Path.of(args.length > 0 ? args[0] : "data");
        Files.createDirectories(dir);
        LocalDate today = LocalDate.now(BAKU);

        // 1. Текущие курсы
        Bulletin latest = fetch(today);
        if (latest != null && latest.rates().size() > 10) {
            StringBuilder sb = new StringBuilder("{\"date\":\"").append(latest.date()).append("\",\"rates\":{");
            boolean first = true;
            for (String code : CODES) {
                Double r = latest.rates().get(code);
                if (r == null) continue;
                if (!first) sb.append(',');
                sb.append('"').append(code).append("\":").append(num(r));
                first = false;
            }
            sb.append("}}\n");
            writeIfChanged(dir.resolve("latest.json"), sb.toString());
            System.out.println("latest: " + latest.date() + ", " + latest.rates().size() + " rates");
        } else {
            System.out.println("latest: site unavailable, kept previous data");
        }

        // 2. История по понедельникам за год
        Path historyFile = dir.resolve("history.csv");
        TreeMap<LocalDate, String[]> rows = readHistory(historyFile);
        LocalDate cutoff = today.minusYears(1).with(DayOfWeek.MONDAY);
        rows.headMap(cutoff).clear(); // старше года - удаляем

        LocalDate next = rows.isEmpty() ? cutoff : rows.lastKey().plusWeeks(1);
        int fetched = 0;
        while (!next.isAfter(today) && fetched < MAX_FETCHES_PER_RUN) {
            Bulletin b = fetch(next);
            if (b == null || b.rates().size() < 10) {
                System.out.println("history: stopped at " + next + " (site unavailable), will continue next run");
                break; // по порядку: следующий запуск продолжит с этой недели
            }
            String[] values = new String[CODES.size()];
            for (int i = 0; i < CODES.size(); i++) {
                Double r = b.rates().get(CODES.get(i));
                values[i] = r == null ? "" : num(r);
            }
            rows.put(next, values);
            fetched++;
            next = next.plusWeeks(1);
            Thread.sleep(1500); // бережём сайт ЦБ
        }
        StringBuilder csv = new StringBuilder("date," + String.join(",", CODES) + "\n");
        rows.forEach((d, v) -> csv.append(d).append(',').append(String.join(",", v)).append('\n'));
        writeIfChanged(historyFile, csv.toString());
        System.out.println("history: " + rows.size() + " weeks, fetched now: " + fetched);
    }

    // Бюллетень ЦБ на дату (в выходные и праздники сайт отдаёт последний действующий)
    static Bulletin fetch(LocalDate date) {
        String url = "https://www.cbar.az/currencies/" + date.format(URL_DATE) + ".xml";
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(30))
                    .header("User-Agent", "Mozilla/5.0 (compatible; AzeriCurrencyConverter-PWA; +https://zakir1953.github.io/azericurrencyconverter/)")
                    .build();
            HttpResponse<byte[]> res = HTTP.send(req, HttpResponse.BodyHandlers.ofByteArray());
            if (res.statusCode() != 200) return null;
            return parse(res.body());
        } catch (Exception e) {
            System.out.println("fetch " + url + ": " + e);
            return null;
        }
    }

    static Bulletin parse(byte[] xml) throws Exception {
        DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
        f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        Document doc = f.newDocumentBuilder().parse(new ByteArrayInputStream(xml));
        String date = doc.getDocumentElement().getAttribute("Date");
        Map<String, Double> rates = new LinkedHashMap<>();
        NodeList valutes = doc.getElementsByTagName("Valute");
        for (int i = 0; i < valutes.getLength(); i++) {
            Element v = (Element) valutes.item(i);
            String code = v.getAttribute("Code");
            if (!CODES.contains(code)) continue; // металлы (XAU, XAG, XPT, XPD) и SDR не нужны
            double nominal = leadingNumber(text(v, "Nominal"), 1.0);
            double value = leadingNumber(text(v, "Value"), 0.0);
            if (value > 0 && nominal > 0) rates.put(code, value / nominal);
        }
        return new Bulletin(date, rates);
    }

    static String text(Element e, String tag) {
        NodeList n = e.getElementsByTagName(tag);
        return n.getLength() > 0 ? n.item(0).getTextContent().trim() : "";
    }

    // "100" -> 100, "1 t.u." -> 1
    static double leadingNumber(String s, double def) {
        String n = s.replaceAll("^([0-9]+(\\.[0-9]+)?).*$", "$1");
        try { return Double.parseDouble(n); } catch (NumberFormatException e) { return def; }
    }

    // 10 значащих цифр без экспоненты: 0.0000404, 1.7
    static String num(double v) {
        return new BigDecimal(v).round(new MathContext(10)).stripTrailingZeros().toPlainString();
    }

    static TreeMap<LocalDate, String[]> readHistory(Path file) throws Exception {
        TreeMap<LocalDate, String[]> rows = new TreeMap<>();
        if (!Files.exists(file)) return rows;
        List<String> lines = Files.readAllLines(file, StandardCharsets.UTF_8);
        if (lines.isEmpty()) return rows;
        String[] header = lines.get(0).split(",", -1);
        for (String line : lines.subList(1, lines.size())) {
            if (line.isBlank()) continue;
            String[] cells = line.split(",", -1);
            String[] values = new String[CODES.size()];
            for (int i = 0; i < CODES.size(); i++) {
                int col = indexOf(header, CODES.get(i));
                values[i] = col > 0 && col < cells.length ? cells[col] : "";
            }
            rows.put(LocalDate.parse(cells[0]), values);
        }
        return rows;
    }

    static int indexOf(String[] arr, String s) {
        for (int i = 0; i < arr.length; i++) if (arr[i].equals(s)) return i;
        return -1;
    }

    static void writeIfChanged(Path file, String content) throws Exception {
        if (Files.exists(file) && Files.readString(file, StandardCharsets.UTF_8).equals(content)) return;
        Files.writeString(file, content, StandardCharsets.UTF_8);
    }
}
