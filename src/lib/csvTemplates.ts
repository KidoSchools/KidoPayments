/** Sample CSVs offered as downloads on the import screens. Column names match the importers. */

export const VENDORS_TEMPLATE =
  'legal_name,gstin,pan,entity_type,address,contact_name,phone,accounts_email,bank_holder,bank_account,bank_ifsc,terms_days,usual_category,msme,tds_section,tds_rate\n' +
  'Sharma Electricals,29ABCDE1234F1Z5,ABCDE1234F,firm,"12 MG Road, Bengaluru",Ravi Sharma,9845012345,accounts@sharma.example,Sharma Electricals,123456789012,HDFC0001234,30,RM,no,194C,2\n';

export const PAST_BILLS_TEMPLATE =
  'vendor_name,gstin,bill_date,amount,description,category,cost_centre\n' +
  'Sri Sai Traders Pvt Ltd,29ABCDE1234F1Z5,15/04/2025,12500,"Housekeeping supplies, floor cleaner",Housekeeping,KOR-01\n';

export const csvDataUrl = (csv: string) => `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
