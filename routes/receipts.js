const express=require("express")
const axios=require("axios")
const verifyToken = require("../middleware/authMiddleware")
const {getUserOrders, updateOrderStatus,fetchReceipt}=require ("../queries.js")
const router=express.Router()
const auth=  {username:process.env.RAZORPAY_API_KEY,
              password:process.env.RAZORPAY_API_SECRET}

async function getPaymentId(orderId){
    try {
        const response = await axios.get(
          `https://api.razorpay.com/v1/orders/${orderId}/payments`,
          { auth }
        );
        const capturedPayment = response.data.items.find(
            (payment) => payment.status === "captured" && !payment.refund_status
          );
          if (capturedPayment) {
            return capturedPayment.id;
          } else {
            console.log("Either refunding or unsucessful")
            return "empty"
          }
      } catch (error) {
        console.error('Error fetching payment ID');
        throw error;
      }
}

async function initiateRefund(payId){
    console.log("Hello")
    try{
        await axios.post(`https://api.razorpay.com/v1/payments/${payId}/refund`,{},{ auth })
    }
    catch(err){
        if(err.status!=400){
            throw err;
        }
        return;
    }
}
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
router.get("/fetch-receipts",verifyToken,async(req,res)=>{
    try{
        const {uid}=req.user
        const orders=await getUserOrders(uid)
        let orderUpdated=false;
        for(var i=0;i<orders.length;i++){
            orderUpdated=true;
            if(orders[i].order_status==="PENDING"){
                
                const payId=await getPaymentId(orders[i].order_id)
                await delay(250)
                if(payId!=="empty"){
                    await initiateRefund(payId)
                }
                await updateOrderStatus(orders[i].order_id,'REFUND INIT')
                orders[i].order_status="REFUND INIT"
                
            }
        }
        console.log("Order updated in the bacjed is",orderUpdated)
        if(orderUpdated){
            try{
            const response= await axios.post('http://localhost:8080/triggerOrderUpdate')
            console.log("Respones in the backend for order triggering is ",response);
            }catch(notificationError){
                console.error('Failed to notify manager: ',notificationError.message)
            }
        }
        console.log(orders)
        return res.status(200).json(
            orders
        )
    }
    catch(error){
        console.error(error.message)
        return res.status(500).json({
            success:false,
            message:`Unable to fetch your receipts please try again later, you will be refunded for any order placed and not 
            received, make sure to visit the receipts page again`
        })
    }
})

router.post("/get-receipt",verifyToken,async(req,res)=>{
    try{
        const {uid}=req.user
        const {order_id}=req.body
        if(!order_id){
            throw new Error;
        }
        const {result_order,result_items}=await fetchReceipt(uid,order_id);
        if(!result_order){
            return res.status(400).json({
                error:"The requested order id does not belong to the user"
            })
        }
        res.json({result_items,result_order})
    }
    catch(err){
        console.log(err.message)
        return res.status(500).json({
            error:"Internal server error, please try again later"
        })
    }
})
module.exports =router