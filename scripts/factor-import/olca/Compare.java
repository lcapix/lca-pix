import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.openlca.core.DataDir;
import org.openlca.core.database.*;
import org.openlca.core.math.*;
import org.openlca.core.matrix.*;
import org.openlca.core.matrix.linking.*;
import org.openlca.core.model.*;
import org.openlca.core.model.descriptors.*;
import org.openlca.core.results.LcaResult;
import org.openlca.jsonld.ZipStore;
import org.openlca.jsonld.input.JsonImport;

/**
 * openLCA's own result for the drawn datasets (R8), to hold ours against. openLCA core 2.7.1 (GreenDelta, MPL-2.0) reads
 * the same packages itself, builds each product system itself and solves it itself; nothing here computes a result.
 *   java -cp 'lib/*' Compare.java DBDIR DRAW.txt EF.tsv OUT.tsv MERGED.zip METHODS.zip...
 * The EF and EN 15804 factors are entered from EF.tsv (our own pairing), so for those two this checks the arithmetic
 * and not which EF substance each US emission was paired with.
 */
public class Compare {
  public static void main(String[] a) throws Exception {
    var dir = new File(a[0]);
    boolean fresh = !dir.exists();
    try (var db = new Derby(dir)) {
      if (fresh) {
        for (int i = 4; i < a.length; i++) {
          try (var z = ZipStore.open(new File(a[i]))) {
            var imp = new JsonImport(z, db);
            if (i == 4) imp.run();
            else for (var id : z.getRefIds(ModelType.IMPACT_METHOD)) {
              var name = z.get(ModelType.IMPACT_METHOD, id).get("name").getAsString();
              if (name.equals("TRACI 2.1") || name.equals("TRACI 2.2") || name.equals("ReCiPe 2016 - Midpoint/H")) imp.run(ModelType.IMPACT_METHOD, id);
            }
          }
          System.out.println("read " + a[i]);
        }
        var flows = new HashMap<String, Flow>();
        ImpactMethod m = null; ImpactCategory c = null; var ms = new ArrayList<ImpactMethod>();
        for (var line : Files.readAllLines(Path.of(a[2]))) {
          var p = line.split("\t");
          if (p[0].equals("#")) {
            if (c != null) { c = db.insert(c); m.impactCategories.add(c); }
            if (m == null || !m.name.equals(p[1])) { if (m != null) ms.add(m); m = ImpactMethod.of(p[1]); }
            c = ImpactCategory.of(p[2], "x");
            continue;
          }
          var f = flows.computeIfAbsent(p[2], k -> db.get(Flow.class, k));
          if (f == null) throw new IllegalStateException("no flow " + p[2]);
          c.factor(f, Double.parseDouble(p[3]));
        }
        c = db.insert(c); m.impactCategories.add(c); ms.add(m);
        for (var x : ms) db.insert(x);
      }
      System.out.println("solver " + org.openlca.nativelib.NativeLib.isLoaded());
      try (var out = new PrintWriter(a[3])) {
        for (var id : Files.readAllLines(Path.of(a[1]))) {
          if (id.isBlank()) continue;
          var p = db.get(org.openlca.core.model.Process.class, id);
          var cfg = new LinkingConfig().providerLinking(ProviderLinking.PREFER_DEFAULTS).preferredType(org.openlca.core.matrix.linking.LinkingConfig.PreferredType.UNIT_PROCESS);
          var sys = new ProductSystemBuilder(db, cfg).build(p);
          var flow = p.quantitativeReference.flow;
          for (var m : db.getAll(ImpactMethod.class)) {
            if (!Set.of("IPCC", "TRACI 2.1", "TRACI 2.2", "ReCiPe 2016 - Midpoint/H", "EF 3.1", "EN 15804+A2").contains(m.name)) continue;
            var setup = CalculationSetup.of(sys).withAllocation(AllocationMethod.USE_DEFAULT).withImpactMethod(m)
              .withFlowPropertyFactor(flow.getReferenceFactor()).withUnit(flow.getReferenceUnit()).withAmount(1);
            var r = new SystemCalculator(db).calculate(setup);
            for (var v : r.getTotalImpacts()) out.println(id + "\t" + m.name + "\t" + v.impact().name + "\t" + v.value());
            r.dispose();
          }
          out.flush();
          System.out.println(id + " " + sys.processes.size() + " " + p.name);
        }
      }
    }
  }
}
